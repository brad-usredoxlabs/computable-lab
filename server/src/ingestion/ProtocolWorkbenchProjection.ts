import {protocolDocument} from './ProtocolDocument.js';
import type { ProtocolCandidate } from './vendor-protocol/types.js';
import { materializeBranchCandidate } from '../protocol-intake/materializeBranchCandidate.js';

export interface SourcePage { pageNumber: number; text: string }
export interface ProtocolPreview extends Record<string, unknown> {
  steps: Array<Record<string, unknown> & { stepId: string }>;
}
export function sourceQuestions(candidate: ProtocolCandidate, choices: Record<string, string>) {
  const axes = candidate.branchAxes ?? [];
  const governed = (axis: typeof axes[number]) => new Set(axis.conditions.flatMap(condition => condition.then_stepIds ?? []));
  const possible = (id: string, except: string) => axes.every(axis => {
    if (axis.axisId === except || !choices[axis.axisId] || !governed(axis).has(id)) return true;
    return axis.conditions.find(condition => condition.id === choices[axis.axisId])?.then_stepIds?.includes(id) ?? false;
  });
  const states = axes.map(axis => {
    const ids = [...governed(axis)];
    if (ids.length && ids.every(id => !possible(id, axis.axisId))) return { axis, state: 'inactive' as const };
    const waiting = axes.some(parent => {
      if (parent.axisId === axis.axisId || choices[parent.axisId] || !ids.length) return false;
      const parentIds = governed(parent);
      if (!ids.every(id => parentIds.has(id))) return false;
      return parent.conditions.some(option => !ids.some(id => option.then_stepIds?.includes(id)))
        && parent.conditions.some(option => ids.some(id => option.then_stepIds?.includes(id)));
    });
    return { axis, state: waiting ? 'pending' as const : 'active' as const };
  });
  // Cyclic annotations still expose the choices for human resolution; they
  // never select a biological alternative by default.
  if (!states.some(item => item.state === 'active') && states.some(item => item.state === 'pending')) {
    return states.map(item => item.state === 'pending' ? { ...item, state: 'active' as const } : item);
  }
  return states;
}

export function choicesComplete(candidate: ProtocolCandidate, choices: Record<string, string>) {
  return sourceQuestions(candidate, choices).every(({ axis, state }) => state === 'inactive' || (state === 'active' && axis.conditions.some(option => option.id === choices[axis.axisId])));
}
const normalized = (text: string) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim();

/** Keep unrepresented source paragraphs visible for human review. This is a
 * quotation coverage check, not a claim that the model understood every clause. */
export function unmappedSourceContext(candidate: ProtocolCandidate, pages: SourcePage[]) {
  const anchors = [
    ...candidate.steps, ...candidate.materials, ...candidate.equipment,
    ...candidate.labware, ...candidate.notes, ...candidate.outputs, ...candidate.tables,
  ].map(item => ({ text: normalized(item.sourceText), start: item.provenance.pageStart, end: item.provenance.pageEnd ?? item.provenance.pageStart }));
  for (const axis of candidate.branchAxes ?? []) for (const evidence of axis.evidence ?? []) {
    if (evidence.page) anchors.push({ text: normalized(evidence.quote), start: evidence.page, end: evidence.page });
  }
  return pages.flatMap(page => page.text.split(/\n\s*\n|\n(?=\s*\d+[.)]\s)/u).flatMap(text => {
    const paragraph = normalized(text);
    if (!/[\p{L}]/u.test(paragraph)) return [];
    const quotes = anchors.filter(anchor => anchor.start <= page.pageNumber && anchor.end >= page.pageNumber && anchor.text);
    if (quotes.some(anchor => anchor.text.includes(paragraph))) return [];
    let remainder = paragraph;
    for (const anchor of quotes.sort((a, b) => b.text.length - a.text.length)) remainder = remainder.split(anchor.text).join(' ');
    // Ignore short headings and isolated labels; keep substantial untouched
    // source prose, including introductory conditional instructions.
    return normalized(remainder).length >= 40 ? [{ page: page.pageNumber, text: text.trim() }] : [];
  }));
}

/** Referential/evidence compilation, after the ordinary Ajv shape check. */
export function validateSourceAnnotations(candidate: ProtocolCandidate, pages: SourcePage[]): string[] {
  const errors: string[] = [];
  const pageText = new Map(pages.map(page => [page.pageNumber, normalized(page.text)]));
  const quotation = (text: string, provenance: { pageStart: number; pageEnd?: number }) => {
    const end = provenance.pageEnd ?? provenance.pageStart;
    if (end < provenance.pageStart || !pageText.has(provenance.pageStart) || !pageText.has(end)) return false;
    const source = pages.filter(page => page.pageNumber >= provenance.pageStart && page.pageNumber <= end).map(page => normalized(page.text)).join(' ');
    return !!normalized(text) && source.includes(normalized(text));
  };
  const ids = new Set(candidate.steps.map(step => step.id));
  if (ids.size !== candidate.steps.length) errors.push('Duplicate source step IDs');
  const axes = new Set<string>();
  for (const step of candidate.steps) {
    if (step.provenance.documentId !== candidate.source.documentId) errors.push(`Wrong source document for ${step.id}`);
    if (!quotation(step.sourceText, step.provenance)) errors.push(`Source quotation for ${step.id} is not present on page ${step.provenance.pageStart}`);
  }
  for (const item of [...candidate.materials, ...candidate.equipment, ...candidate.labware, ...candidate.notes, ...candidate.outputs, ...candidate.tables]) {
    if (item.provenance.documentId !== candidate.source.documentId) errors.push(`Wrong source document for ${item.id}`);
    if (!quotation(item.sourceText, item.provenance)) errors.push(`Source quotation for ${item.id} is not present on page ${item.provenance.pageStart}`);
  }
  for (const axis of candidate.branchAxes ?? []) {
    if (axes.has(axis.axisId)) errors.push(`Duplicate axis ${axis.axisId}`);
    axes.add(axis.axisId);
    if (!axis.evidence?.length) errors.push(`Missing source evidence for ${axis.axisId}`);
    for (const evidence of axis.evidence ?? []) {
      const text = evidence.page ? pageText.get(evidence.page) : undefined;
      if (!text || !normalized(evidence.quote) || !text.includes(normalized(evidence.quote))) errors.push(`Invalid source evidence for ${axis.axisId} on page ${evidence.page}`);
    }
    const options = new Set<string>();
    for (const condition of axis.conditions) {
      if (options.has(condition.id)) errors.push(`Duplicate option ${axis.axisId}/${condition.id}`);
      options.add(condition.id);
      for (const id of condition.then_stepIds ?? []) if (!ids.has(id)) errors.push(`Unknown source step ${id} in ${axis.axisId}`);
    }
  }
  return errors;
}

/** Source annotations supply options; the compiler supplies their predicates. */
export function bindSourceAxes(candidate: ProtocolCandidate): ProtocolCandidate {
  return { ...candidate, ...(candidate.branchAxes ? { branchAxes: candidate.branchAxes.map(axis => ({
    ...axis, choiceKey: 'branchSelection', conditions: axis.conditions.map(condition => ({
      id: condition.id, ...(condition.label ? { label: condition.label } : {}), then_stepIds: condition.then_stepIds ?? [],
      predicate: { op: 'equals', path: `$.branchSelection.${axis.axisId}`, value: condition.id },
    })),
  })) } : {}) };
}

export function projectProtocolBranch(candidate: ProtocolCandidate, family: ProtocolPreview, choices: Record<string, string>) {
  for (const key of Object.keys(choices)) if (!(candidate.branchAxes ?? []).some(axis => axis.axisId === key)) throw new Error(`Unknown branch axis ${key}`);
  if (!choicesComplete(candidate, choices)) throw new Error('Answer every applicable source question');
  const selected = materializeBranchCandidate(candidate, sourceQuestions(candidate, choices).filter(item => item.state === 'active').map(item => item.axis), choices);
  const familyIds = new Set(family.steps.map(step => step.stepId));
  for (const step of selected.steps) if (!familyIds.has(step.id)) throw new Error(`Family draft is missing source step ${step.id}`);
  const full = procedureProjection(candidate, family, selected.steps)
  const document = protocolDocument(selected, full.draft)
  const procedures = document.procedures.map(section => {
    const ids = new Set(section.steps.map(step=>step.stepId))
    const part = procedureProjection(candidate, family, selected.steps.filter(step=>ids.has(step.id)))
    part.draft.title = section.title
    return {...part, sectionId:section.sectionId, calls:section.calls}
  })
  const called = new Set(procedures.flatMap(part=>part.calls.map(call=>call.sectionId)))
  const primary = procedures.find(part=>!called.has(part.sectionId)) ?? procedures[0]
  const related = procedures.filter(part=>part!==primary)
  return { ...(primary ?? full), formulations:document.formulations, related, calls: primary?.calls ?? [] }
}

function procedureProjection(candidate: ProtocolCandidate, family: ProtocolPreview, steps: ProtocolCandidate['steps']) {
  const selectedIds = new Set(steps.map(step=>step.id))
  const used = (key: 'materials' | 'equipment' | 'labware') => new Set(steps.flatMap(step => step[key]).map(label => normalized(label).toLowerCase()));
  const resources = (key: 'materials' | 'equipment' | 'labware') => candidate[key].filter(item => used(key).has(normalized(item.label).toLowerCase()) || used(key).has(item.id));
  const draft: ProtocolPreview = { ...structuredClone(family), steps: family.steps.filter(step => selectedIds.has(step.stepId)).map((step, i) => ({ ...structuredClone(step), ordinal: i + 1 })) };
  const roles = draft.roles as Record<string, Array<{ roleId: string }>> | undefined;
  if (roles) {
    const referenced = new Set(draft.steps.flatMap(step => ((step.intent as { materialNeeds?: Array<{ need: string }> } | undefined)?.materialNeeds ?? []).map(need => need.need)));
    for (const [roleKind, resourceKind] of [['materialRoles', 'materials'], ['instrumentRoles', 'equipment'], ['labwareRoles', 'labware']] as const) {
      const activeIds = new Set(resources(resourceKind).map(item => item.id));
      if (roles[roleKind]) roles[roleKind] = roles[roleKind]!.filter(role => activeIds.has(role.roleId) || referenced.has(role.roleId));
    }
  }
  // The preview is a selected branch, while the full family remains in its
  // own draft. Keeping axes here would falsely promise discarded steps.
  delete draft.branch_axes;
  return { draft, sourceSteps: steps, materials: resources('materials'), equipment: resources('equipment'), labware: resources('labware') };
}
