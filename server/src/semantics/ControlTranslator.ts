/**
 * Controls Plan 3 (M2) — AI Control Translator & channel-mismatch gap-finder.
 *
 * The biologist states a control in one sentence; the system infers the
 * structured Context/Observable/Assertion card WITHOUT nagging for unstated
 * numeric thresholds (specifications/controls-and-empirical-qms.md §3.3;
 * specifications/ai-drafting-and-ui-projection.md).
 *
 * Boundary:
 *  - The AI is a TRANSLATOR behind the injected ControlProposalPort. The
 *    production-default port is the declarative phrase mapping declared in
 *    config/controls/control-translation.yaml (DATA, per-call load,
 *    CONTROL_TRANSLATION_POLICY_PATH overridable for a private stack) —
 *    never a baked-in mock, never a live-LLM requirement for automated
 *    checks.
 *  - The compiler checks here are mechanical resolution only: no policy
 *    constants live in this file. Everything (role vocabulary, tolerances,
 *    copy fragments) is declared in the policy data.
 *  - Compilation performs ZERO writes. Accept goes through the existing
 *    RoleAssignmentService path (no second writer).
 *
 * Deterministic checks:
 *  - never fabricate events, reagents, or unstated numeric thresholds —
 *    mechanism entries resolve to actual derived CTX entries; target terms
 *    must appear in the scientist's own sentence;
 *  - when reagent spectral metadata AND the channel Ex/Em both exist, the
 *    spectra are compared and a concrete mismatch warning is emitted;
 *    when either is missing, an explicit "spectrum unknown — not compared"
 *    gap replaces guessing;
 *  - a missing indicator reagent is an explicit unresolved gap;
 *  - save-with-gaps stays allowed (the compiled card carries the gaps).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import type { RecordStore } from '../store/types.js';
import { object } from '../revisions/RecordRevisionService.js';
import { deriveWellContext } from './deriveWellContext.js';
import { resolveMaterialConcept, ControlLabMemory, type ControlPattern } from './ControlLabMemory.js';
import { findReagentSpectrum } from '../registry/ReagentSpectrumRegistry.js';

export const CONTROL_TRANSLATION_POLICY_FILE = 'config/controls/control-translation.yaml';

/** Production location of the translation policy (module-relative). */
export function defaultControlTranslationPolicyPath(): string {
  return process.env.CONTROL_TRANSLATION_POLICY_PATH
    || fileURLToPath(new URL(`../../../${CONTROL_TRANSLATION_POLICY_FILE}`, import.meta.url));
}

// ---------------------------------------------------------------------------
// Policy data (config/controls/control-translation.yaml)
// ---------------------------------------------------------------------------

export interface ControlTranslationPolicy {
  roleVocabulary: string[];
  roleKeywords: Array<{ roleType: string; phrases: string[] }>;
  expectedBehaviorDefaults: Record<string, string>;
  channelMatch: { excitationToleranceNm: number; emissionToleranceNm: number };
  diagnostics: Record<string, string>;
}

function requireNumber(value: unknown, field: string, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Malformed control translation policy at ${path}: '${field}' must be a number`);
  return value;
}

/** Load + structurally validate the translation policy. ABSENT file = LOUD
 * off (console.warn; every translation reports the noPolicy gap). Malformed
 * data THROWS naming the path. */
export function loadControlTranslationPolicy(filePath = defaultControlTranslationPolicyPath()): ControlTranslationPolicy | null {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    console.warn(`control translation policy absent at ${filePath} — AI control translation is OFF for this run (declared-data gap, never silent)`);
    return null;
  }
  let parsed: unknown;
  try { parsed = parseYaml(raw); } catch (err) {
    throw new Error(`Cannot parse control translation policy at ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const doc = object(parsed);
  if (Object.keys(doc).length === 0) {
    console.warn(`control translation policy at ${filePath} is empty — AI control translation is OFF (declared-data gap, never silent)`);
    return null;
  }
  const vocabulary = doc.roleVocabulary;
  if (!Array.isArray(vocabulary) || vocabulary.some(entry => typeof entry !== 'string')) {
    throw new Error(`Malformed control translation policy at ${filePath}: 'roleVocabulary' must be a list of role-type strings`);
  }
  const keywordsRaw = doc.roleKeywords;
  if (!Array.isArray(keywordsRaw)) throw new Error(`Malformed control translation policy at ${filePath}: 'roleKeywords' must be a list`);
  const roleKeywords: ControlTranslationPolicy['roleKeywords'] = [];
  for (const entry of keywordsRaw) {
    const keyword = object(entry);
    const roleType = typeof keyword.roleType === 'string' ? keyword.roleType : '';
    const phrases = Array.isArray(keyword.phrases) ? keyword.phrases.filter((p): p is string => typeof p === 'string') : [];
    if (!roleType || phrases.length === 0) throw new Error(`Malformed control translation policy at ${filePath}: every roleKeywords entry needs 'roleType' and 'phrases'`);
    roleKeywords.push({ roleType, phrases });
  }
  const defaultsRaw = object(doc.expectedBehaviorDefaults);
  const expectedBehaviorDefaults: Record<string, string> = {};
  for (const [role, behavior] of Object.entries(defaultsRaw)) {
    if (typeof behavior === 'string') expectedBehaviorDefaults[role] = behavior;
  }
  const match = object(doc.channelMatch);
  const diagnostics = object(doc.diagnostics);
  return {
    roleVocabulary: vocabulary,
    roleKeywords,
    expectedBehaviorDefaults,
    channelMatch: {
      excitationToleranceNm: requireNumber(match.excitationToleranceNm, 'channelMatch.excitationToleranceNm', filePath),
      emissionToleranceNm: requireNumber(match.emissionToleranceNm, 'channelMatch.emissionToleranceNm', filePath),
    },
    diagnostics: Object.fromEntries(Object.entries(diagnostics).filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
  };
}

function diagnostic(policy: ControlTranslationPolicy | null, key: string, values: Record<string, string | number> = {}): string {
  const template = policy?.diagnostics[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole);
}

// ---------------------------------------------------------------------------
// Proposal port — the AI boundary
// ---------------------------------------------------------------------------

/** Spectral metadata for one recorded reagent (vendor/ontology data). */
export interface ReagentSpectrum {
  name: string;
  excitationNm?: number;
  emissionNm?: number;
  source?: string;
}

export interface ControlProposalPortInput {
  /** The scientist's one-sentence description (verbatim). */
  description: string;
  /** Derived context digest: every recorded ingredient with its event id. */
  contents: Array<{ eventId: string; label: string; role?: string; conceptId: string }>;
  /** Attached acquisition channels (readout definitions of the context). */
  readouts: Array<{ id: string; name?: string; mode?: string; excitationNm?: number; emissionNm?: number }>;
  /** Lab-memory matches for the same ingredients + observable (M1). */
  labMemory: ControlPattern[];
}

/** The proposal shape the compiler validates (AI never commits records). */
export interface ControlProposalDraft {
  roleType?: string;
  targetTerm?: string;
  expectedBehavior?: string;
  /** Optional explicit channel binding proposed by the AI/port. */
  readoutDefRef?: { kind: 'record'; id: string; type: string; label?: string };
}

/** The AI boundary. Production wiring declares the mapping via configuration;
 * tests and private stacks inject a controlled deterministic mapping. */
export interface ControlProposalPort {
  propose(input: ControlProposalPortInput): Promise<ControlProposalDraft>;
}

/**
 * Production-default port: the declarative phrase mapping declared in the
 * translation policy (DATA). Deterministic, per-call loaded, and overridable
 * per stack via CONTROL_TRANSLATION_POLICY_PATH — a declared mapping, not a
 * baked-in mock. An absent/empty policy yields an explicit no-port gap.
 */
export class DeclarativeControlProposalPort implements ControlProposalPort {
  constructor(private policyPath = defaultControlTranslationPolicyPath()) {}

  async propose(input: ControlProposalPortInput): Promise<ControlProposalDraft> {
    const policy = loadControlTranslationPolicy(this.policyPath);
    if (!policy) throw new Error(diagnostic(null, 'noPolicy'));
    const description = input.description.toLowerCase();
    const match = policy.roleKeywords.find(entry =>
      entry.phrases.some(phrase => phrase.trim().length > 0 && description.includes(phrase.trim().toLowerCase())));
    const draft: ControlProposalDraft = {};
    if (match) draft.roleType = match.roleType;
    // Target term: mechanically extracted from the scientist's own sentence
    // ("… control for ROS"); never invented.
    const target = /\bfor\s+([A-Za-z][A-Za-z0-9-]*)/.exec(input.description);
    if (target?.[1]) draft.targetTerm = target[1];
    if (draft.roleType && policy.expectedBehaviorDefaults[draft.roleType]) {
      draft.expectedBehavior = policy.expectedBehaviorDefaults[draft.roleType]!;
    }
    // A lab-memory match on the same ingredients carries its prior channel.
    const prior = input.labMemory[0];
    if (prior?.readoutDefRef && draft.readoutDefRef === undefined) {
      draft.readoutDefRef = { kind: 'record', id: prior.readoutDefRef.id, type: prior.readoutDefRef.type,
        ...(typeof prior.readoutDefRef.label === 'string' ? { label: prior.readoutDefRef.label } : {}) };
    }
    return draft;
  }
}

// ---------------------------------------------------------------------------
// Compiled card
// ---------------------------------------------------------------------------

export interface CompiledControlProposal {
  /** The scientist's verbatim sentence (justification source). */
  description: string;
  role: { roleType: string; roleFamily: 'control' };
  /** Only carried when it appears in the scientist's own sentence. */
  targetTerm?: string;
  /** Mechanism lines, each linked to an actual derived CTX entry. */
  mechanism: Array<{ eventId: string; label: string; role?: string; provenanceLayer: string; conceptId: string }>;
  observable: {
    binding: 'explicit' | 'spectral-match' | 'single-channel' | 'unresolved';
    channel?: { id: string; label?: string; mode?: string; excitationNm?: number; emissionNm?: number };
    indicator?: { name: string; excitationNm?: number; emissionNm?: number; source?: string; eventId: string };
  };
  expectedBehavior?: string;
  warnings: Array<{ code: string; message: string }>;
  gaps: Array<{ code: string; message: string }>;
  /** Per-field epistemic sources for the generated CTX-* properties. */
  epistemicSources: Array<{ field: string; source: string; detail?: string }>;
  labMemory: ControlPattern[];
  signature: string;
}

export interface ControlTranslationRequest {
  measurementContextRef: string;
  wells?: string[];
  subjectRef?: { id: string; type?: string };
  /** Explicit channel choice by the scientist (wins over spectral match). */
  readoutDefRef?: string;
  description: string;
}

type Ctx = { store: RecordStore; authorizationService?: { canAccess(userId: string | null | undefined, action: string, record: import('../store/types.js').RecordEnvelope): Promise<boolean> } };

interface ChannelInfo { id: string; label?: string; mode?: string; excitationNm?: number; emissionNm?: number }

const spectrumText = (ex: number | undefined, em: number | undefined): string =>
  [ex, em].every((v): v is number => typeof v === 'number') ? `${ex}/${em}` : 'Ex/Em not recorded';

export class ControlTranslator {
  constructor(
    private ctx: Ctx,
    private actor: string,
    private options: {
      policyPath?: string;
      /** Injected AI boundary; defaults to the declarative policy port. */
      port?: ControlProposalPort;
      /** Spectral metadata resolver (defaults to the declarative registry). */
      resolveSpectrum?: (name: string) => ReagentSpectrum | undefined;
    } = {},
  ) {}

  /**
   * Compile a one-sentence control description into the review card.
   * Read-only: zero store writes, by construction and by test.
   */
  async compile(request: ControlTranslationRequest): Promise<{ proposal: CompiledControlProposal }> {
    const { store } = this.ctx;
    const policy = loadControlTranslationPolicy(this.options.policyPath ?? defaultControlTranslationPolicyPath());
    const policyGap: Array<{ code: string; message: string }> = [];
    if (!policy) policyGap.push({ code: 'no-policy', message: diagnostic(policy, 'noPolicy') });

    const measurement = await store.get(request.measurementContextRef);
    if (!measurement || object(measurement.payload).kind !== 'measurement-context') {
      throw new Error(`The measurement context is missing: ${request.measurementContextRef}.`);
    }
    if (this.ctx.authorizationService
      && !await this.ctx.authorizationService.canAccess(this.actor, 'read', measurement)) {
      throw new Error('You do not have access to translate controls for this measurement context.');
    }
    const m = object(measurement.payload);
    const sourceId = String(object(m.source_ref).id ?? '');
    const description = request.description.trim();

    const derived = await deriveWellContext(store, {
      sourceRef: { id: sourceId || request.measurementContextRef },
      wellIds: (request.wells ?? []).slice().sort(),
      ...(request.subjectRef ? { subjectRef: { id: request.subjectRef.id, ...(request.subjectRef.type ? { type: request.subjectRef.type } : {}) } } : {}),
    });

    // Ingredient digest: resolved up the provenance hierarchy, recorded
    // names for spectrum matching. Read-only.
    const contents: ControlProposalPortInput['contents'] = [];
    const indicatorCandidates: Array<{ name: string; eventId: string; spectrum?: ReagentSpectrum; ambiguous?: boolean }> = [];
    for (const content of derived.contents) {
      const ref = content.material_ref;
      const conceptId = ref ? await resolveMaterialConcept(store, { kind: ref.kind, id: ref.id }) : '';
      const label = ref?.label ?? content.name ?? 'Unlinked material';
      contents.push({
        eventId: content.event_id, label,
        ...(content.role ? { role: content.role } : {}),
        conceptId,
      });
      // Indicator detection: content whose recorded event role says detection,
      // or any content carrying vendor/ontology spectral metadata.
      const spectra = this.resolveSpectraFor(label);
      const looksLikeIndicator = content.role === 'detection' || spectra.length > 0;
      if (!looksLikeIndicator) continue;
      if (spectra.length > 1) {
        indicatorCandidates.push({ name: label, eventId: content.event_id, ambiguous: true });
      } else if (spectra.length === 1 && spectra[0]) {
        indicatorCandidates.push({ name: label, eventId: content.event_id, spectrum: spectra[0] });
      } else {
        indicatorCandidates.push({ name: label, eventId: content.event_id });
      }
    }

    // Attached channels: Ex/Em come from the readout-definition records
    // (Plan 2 fact) — never invented.
    const readoutRefs = Array.isArray(m.readout_def_refs) ? m.readout_def_refs as unknown[] : [];
    const channels: ChannelInfo[] = [];
    for (const entry of readoutRefs) {
      const id = String(object(entry).id ?? '');
      if (!id) continue;
      const record = await store.get(id);
      const payload = record ? object(record.payload) : {};
      channels.push({
        id,
        ...(typeof payload.name === 'string' ? { label: payload.name } : {}),
        ...(typeof payload.mode === 'string' ? { mode: payload.mode } : {}),
        ...(typeof payload.excitation_nm === 'number' ? { excitationNm: payload.excitation_nm } : {}),
        ...(typeof payload.emission_nm === 'number' ? { emissionNm: payload.emission_nm } : {}),
      });
    }

    // Lab memory (M1): prior accepted patterns for the same ingredients.
    const memory = new ControlLabMemory({ store, ...(this.ctx.authorizationService ? { authorizationService: this.ctx.authorizationService } : {}) }, this.actor);
    const lookup = await memory.matchingPatterns(this.actor, {
      measurementContextRef: request.measurementContextRef,
      wells: request.wells ?? [],
      ...(request.subjectRef ? { subjectRef: request.subjectRef } : {}),
      ...(request.readoutDefRef ? { readoutDefRef: request.readoutDefRef } : {}),
    });

    // The AI boundary: a proposal, never a commit.
    const port = this.options.port ?? new DeclarativeControlProposalPort(this.options.policyPath);
    const draft = await port.propose({
      description,
      contents,
      readouts: channels.map(channel => ({ id: channel.id, ...(channel.label ? { name: channel.label } : {}), ...(channel.mode ? { mode: channel.mode } : {}), ...(channel.excitationNm !== undefined ? { excitationNm: channel.excitationNm } : {}), ...(channel.emissionNm !== undefined ? { emissionNm: channel.emissionNm } : {}) })),
      labMemory: lookup.patterns,
    });

    const warnings: Array<{ code: string; message: string }> = [...policyGap];
    const gaps: Array<{ code: string; message: string }> = [];

    // Mechanical role validation against the declared vocabulary.
    const proposedRole = typeof draft.roleType === 'string' ? draft.roleType : undefined;
    let roleType = proposedRole;
    if (!roleType || (policy && !policy.roleVocabulary.includes(roleType))) {
      if (proposedRole && policy) {
        gaps.push({ code: 'role-not-in-vocabulary', message: diagnostic(policy, 'roleNotInVocabulary', { role: proposedRole }) });
      }
      // A lab-memory match carries a prior accepted role — reuse, not invention.
      const priorRole = lookup.patterns[0]?.roleType;
      if (priorRole && (!policy || policy.roleVocabulary.includes(priorRole))) roleType = priorRole;
    }
    if (!roleType) roleType = 'other';

    // Target term: carried only when it appears in the scientist's sentence.
    let targetTerm: string | undefined;
    if (typeof draft.targetTerm === 'string' && draft.targetTerm.trim()) {
      if (description.toLowerCase().includes(draft.targetTerm.trim().toLowerCase())) {
        targetTerm = draft.targetTerm.trim();
      } else if (policy) {
        gaps.push({ code: 'target-not-stated', message: diagnostic(policy, 'targetNotStated') });
      }
    }

    // Expected behavior: the port's declared value, else the policy default.
    let expectedBehavior = typeof draft.expectedBehavior === 'string' ? draft.expectedBehavior : undefined;
    if (!expectedBehavior && policy) expectedBehavior = policy.expectedBehaviorDefaults[roleType];
    if (!expectedBehavior && policy) {
      gaps.push({ code: 'behavior-not-declared', message: diagnostic(policy, 'behaviorNotDeclared') });
    }

    // Channel binding: explicit choice > spectral match > single attached
    // channel. Never invented; every decision is recorded as `binding`.
    const chosenIndicator = indicatorCandidates.find(candidate => candidate.spectrum);
    let binding: CompiledControlProposal['observable']['binding'] = 'unresolved';
    let channel: ChannelInfo | undefined;
    const explicitId = request.readoutDefRef ?? draft.readoutDefRef?.id;
    if (explicitId) {
      channel = channels.find(entry => entry.id === explicitId);
      if (channel) binding = 'explicit';
    }
    if (!channel && chosenIndicator?.spectrum) {
      const tolEx = policy?.channelMatch.excitationToleranceNm;
      const tolEm = policy?.channelMatch.emissionToleranceNm;
      const matches = channels.filter(entry =>
        entry.excitationNm !== undefined && entry.emissionNm !== undefined
        && chosenIndicator.spectrum!.excitationNm !== undefined && chosenIndicator.spectrum!.emissionNm !== undefined
        && (tolEx === undefined || Math.abs(entry.excitationNm - chosenIndicator.spectrum!.excitationNm!) <= tolEx)
        && (tolEm === undefined || Math.abs(entry.emissionNm - chosenIndicator.spectrum!.emissionNm!) <= tolEm));
      if (matches.length === 1) { channel = matches[0]; binding = 'spectral-match'; }
      else if (matches.length > 1 && policy) {
        gaps.push({ code: 'ambiguous-channel', message: `${matches.length} attached channels match the recorded indicator spectrum; choose one explicitly.` });
      }
    }
    if (!channel && channels.length === 1) { channel = channels[0]; binding = 'single-channel'; }
    if (!channel && chosenIndicator && policy) {
      gaps.push({ code: 'no-channel', message: diagnostic(policy, 'noChannel') });
    }

    // Spectral comparison: only when BOTH spectra exist; otherwise an
    // explicit "unknown — not compared" gap, never a guess.
    if (indicatorCandidates.length === 0) {
      if (policy) gaps.push({ code: 'missing-indicator', message: diagnostic(policy, 'missingIndicator') });
    } else if (indicatorCandidates.some(candidate => candidate.ambiguous) && policy) {
      gaps.push({ code: 'ambiguous-indicator-spectrum', message: `More than one declared spectrum claims '${indicatorCandidates.find(c => c.ambiguous)?.name}'; the spectrum was not guessed.` });
    }
    if (chosenIndicator?.spectrum && channel) {
      const s = chosenIndicator.spectrum;
      if (s.excitationNm !== undefined && s.emissionNm !== undefined && channel.excitationNm !== undefined && channel.emissionNm !== undefined) {
        const tolEx = policy?.channelMatch.excitationToleranceNm ?? 0;
        const tolEm = policy?.channelMatch.emissionToleranceNm ?? 0;
        const within = Math.abs(channel.excitationNm - s.excitationNm) <= tolEx && Math.abs(channel.emissionNm - s.emissionNm) <= tolEm;
        if (!within && policy) {
          warnings.push({ code: 'channel-mismatch', message: diagnostic(policy, 'channelMismatch', {
            indicator: chosenIndicator.name,
            indicatorSpectrum: spectrumText(s.excitationNm, s.emissionNm),
            channel: channel.label ?? channel.id,
            channelSpectrum: spectrumText(channel.excitationNm, channel.emissionNm),
          }) });
        }
      } else if (policy) {
        gaps.push({ code: 'spectrum-unknown', message: diagnostic(policy, 'spectrumUnknown', { subject: chosenIndicator.name }) });
      }
    } else if (indicatorCandidates.length > 0 && policy && !indicatorCandidates.some(candidate => candidate.spectrum)) {
      gaps.push({ code: 'spectrum-unknown', message: diagnostic(policy, 'spectrumUnknown', { subject: indicatorCandidates[0]!.name }) });
    }

    // Epistemic sources, per field — carried into the generated CTX-*
    // properties on accept (the open properties map is the declared carrier).
    const epistemicSources: CompiledControlProposal['epistemicSources'] = [
      { field: 'role_type', source: proposedRole ? 'ai-proposed-scientist-accepted' : 'derived-from-event-graph' },
      { field: 'mechanism', source: 'derived-from-event-graph', detail: `${derived.eventIds.length} recorded event(s)` },
    ];
    if (chosenIndicator?.spectrum) {
      epistemicSources.push({ field: 'indicator_spectrum', source: 'vendor-or-ontology-metadata',
        ...(chosenIndicator.spectrum.source ? { detail: chosenIndicator.spectrum.source } : {}) });
    }
    if (targetTerm) epistemicSources.push({ field: 'target_term', source: 'ai-proposed-scientist-accepted' });
    if (expectedBehavior) epistemicSources.push({ field: 'expected_behavior', source: 'ai-proposed-scientist-accepted' });

    return {
      proposal: {
        description,
        role: { roleType, roleFamily: 'control' },
        ...(targetTerm ? { targetTerm } : {}),
        mechanism: contents.map(content => ({
          eventId: content.eventId, label: content.label,
          ...(content.role ? { role: content.role } : {}),
          provenanceLayer: derived.contents.find(entry => entry.event_id === content.eventId)?.provenance_layer ?? 'material',
          conceptId: content.conceptId,
        })),
        observable: {
          binding,
          ...(channel ? { channel: { id: channel.id, ...(channel.label ? { label: channel.label } : {}), ...(channel.mode ? { mode: channel.mode } : {}), ...(channel.excitationNm !== undefined ? { excitationNm: channel.excitationNm } : {}), ...(channel.emissionNm !== undefined ? { emissionNm: channel.emissionNm } : {}) } } : {}),
          ...(chosenIndicator?.spectrum ? { indicator: {
            name: chosenIndicator.spectrum.name,
            ...(chosenIndicator.spectrum.excitationNm !== undefined ? { excitationNm: chosenIndicator.spectrum.excitationNm } : {}),
            ...(chosenIndicator.spectrum.emissionNm !== undefined ? { emissionNm: chosenIndicator.spectrum.emissionNm } : {}),
            ...(chosenIndicator.spectrum.source ? { source: chosenIndicator.spectrum.source } : {}),
            eventId: chosenIndicator.eventId,
          } } : {}),
        },
        ...(expectedBehavior ? { expectedBehavior } : {}),
        warnings,
        gaps,
        epistemicSources,
        labMemory: lookup.patterns,
        signature: lookup.signature,
      },
    };
  }

  /** Spectral metadata for a recorded material name (injected or registry). */
  private resolveSpectraFor(label: string): Array<ReagentSpectrum & { name: string }> {
    if (this.options.resolveSpectrum) {
      const spectrum = this.options.resolveSpectrum(label);
      return spectrum ? [spectrum] : [];
    }
    return findReagentSpectrum(label).map(entry => ({
      name: entry.name,
      ...(entry.excitation_nm !== undefined ? { excitationNm: entry.excitation_nm } : {}),
      ...(entry.emission_nm !== undefined ? { emissionNm: entry.emission_nm } : {}),
      ...(entry.source ? { source: entry.source } : {}),
    }));
  }
}