// A clarification describes one compiler slot. Labels and suggestions have no binding authority.
import type { AgentClarificationRequest } from '../ai/types.js';
import type { Argument, Expression } from './ast.js';
import type { CllDesign } from './chat.js';
import type { ResolutionContext } from './resolve.js';

const words = (name: string) =>
  name === 'volumeUl'
    ? 'volume (µL)'
    : name
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replaceAll('_', ' ')
        .toLowerCase();

const seriesQuestions = new Map([
  ['factor', 'What dilution factor should each step of {series} use?'],
  ['points', 'How many points should {series} contain?'],
  ['finalWellVolumeUl', 'What final volume in µL should remain in each well of {series}?'],
  ['targetFormat', 'What plate format should receive {series}?'],
  ['replicates', 'How many replicates of {series} should the design include?'],
  ['volumeUl', 'What transfer volume in µL should each step of {series} use?'],
]);

function ungroup(e?: Expression | null): Expression | undefined {
  while (e?.kind === 'group') e = e.value;
  return e ?? undefined;
}

const fieldLabels = new Map([
  ['target', 'Destination plate'],
  ['targetFormat', 'Destination plate format'],
  ['finalWellVolumeUl', 'Final well volume (µL)'],
  ['factor', 'Dilution factor'],
  ['points', 'Dilution points'],
  ['replicates', 'Replicates'],
  ['volumeUl', 'Transfer volume (µL)'],
]);

export function designForm(design: CllDesign, context: ResolutionContext) {
  const s = design.statement;
  const op = context.operations.get(s.operation.name)!;
  const operation = words(s.operation.name);
  const answers = new Map(design.bindings.map((b) => [b.slot, b.value]));
  const resolve = (e?: Expression | null) => {
    const expr = ungroup(e);
    return expr?.kind === 'unknown' ? (ungroup(answers.get(expr.value)) ?? expr) : expr;
  };
  const arg = (args: Argument[], names: string[], field: string) =>
    args.find((a, i) => (a.name ?? names[i]) === field)?.value;
  function child(e: Expression | undefined, fn: string, field: string) {
    if (e?.kind !== 'call' || e.name !== fn) return;
    return resolve(arg(e.args, [...context.functions.get(fn)!.args.keys()], field));
  }
  const fields = new Map<string, Expression>();
  const names = [...op.args.keys()];
  for (const [i, a] of s.operation.args.entries()) fields.set(a.name ?? names[i]!, a.value);
  if (s.from) fields.set('source', s.from);
  if (s.on) fields.set('target', s.on);
  for (const a of s.options) fields.set(a.name!, a.value);
  const roles = new Map<string, string>();
  // A labware constructor gives the inner text slot a picker, without changing its BIND type.
  const labwareLabels = new Set<string>();
  for (const [name, expr] of fields) {
    const value = resolve(expr);
    if (value?.kind === 'unknown') roles.set(value.value, name);
    const nested = child(value, 'labware', 'label');
    if (nested?.kind === 'unknown') {
      roles.set(nested.value, name);
      labwareLabels.add(nested.value);
    }
  }
  const source = resolve(fields.get('source'));
  const column = child(source, 'column_of', 'column');
  const library = child(child(source, 'column_of', 'library'), 'library', 'label');
  const channels = child(resolve(fields.get('instrument')), 'pipette', 'channels');
  const libraryName = library?.kind === 'string' ? library.value : '';
  const series = libraryName ? 'the dilution series from ' + libraryName : 'the dilution series';
  const serial = op.layout === 'series';
  const requirements = new Map<string, { text: string; perWell: boolean }[]>();
  const sourceBytes = Buffer.from(design.source);
  for (const r of s.requirements) {
    const at = resolve(r.at);
    if (at?.kind !== 'unknown') continue;
    const predicate = resolve(r.predicate);
    let perWell = false;
    let state = sourceBytes.subarray(r.predicate.span.start, r.predicate.span.end).toString();
    if (
      predicate?.kind === 'binary' &&
      predicate.operator === '=' &&
      r.each &&
      child(resolve(r.each.collection), 'wells', 'target')
    ) {
      const left = resolve(predicate.left),
        right = resolve(predicate.right);
      const call = left?.kind === 'call' ? left : right;
      const number = call === left ? right : left;
      const position = child(call, 'cell_count', 'position');
      const material = child(call, 'cell_count', 'material');
      if (
        position?.kind === 'name' &&
        position.value === r.each.name &&
        number?.kind === 'decimal' &&
        /^\d+$/.test(number.value) &&
        material?.kind === 'string'
      ) {
        const cells = /\bcells?$/i.test(material.value) ? material.value : material.value + ' cells';
        state = BigInt(number.value).toLocaleString('en-US') + ' ' + cells;
        perWell = true;
      }
    }
    const states = requirements.get(at.value) ?? [];
    states.push({ text: state, perWell });
    requirements.set(at.value, states);
  }
  const medium = child(resolve(fields.get('medium')), 'material', 'label');
  const symbol = (field: string) => {
    const value = resolve(fields.get(field));
    return value?.kind === 'name' ? words(value.value) : '';
  };
  const title = operation.charAt(0).toUpperCase() + operation.slice(1);
  const summary = {
    title: [title, libraryName].filter(Boolean).join(' · '),
    details: [
      symbol('environment'),
      symbol('operator'),
      channels?.kind === 'decimal' ? channels.value + '-channel pipette' : '',
      medium?.kind === 'string' ? medium.value : '',
      symbol('direction').replaceAll(' ', '-'),
    ].filter(Boolean),
  };
  // Project compiler obligations into scientist decisions. Preserve every raw diagnostic.
  const projected = new Map<string, CllDesign['decisions'][number]>();
  const alternatives = new Map<string, { slot: string; expected: 'labware' | 'text' }>();
  const authored = new Map(
    design.diagnostics.filter((d) => d.code === 'CLL_DECISION').map((d) => [d.slot, d.span]),
  );
  for (const decision of design.decisions) {
    const field = decision.field;
    // Nested unknowns (e.g. a column called ?replicates) are not operation arguments.
    const role =
      roles.get(field) ??
      (authored.has(field) && authored.get(field)!.start !== s.operation.span.start ? undefined : field);
    const rule = role && op.parameters?.get(role);
    if (!rule || !('dependsOn' in rule)) {
      if (!rule || rule.responsibility !== 'deferred-decision') projected.set(field, decision);
      continue;
    }
    for (const input of rule.dependsOn) {
      // Explicit input slots are handled by their own decision, including aliases.
      if (fields.has(input) || answers.has(input) || authored.has(input)) continue;
      const dependency = op.parameters?.get(input);
      if (
        dependency?.responsibility !== 'scientist-decision' &&
        dependency?.responsibility !== 'resource-requirement'
      )
        continue;
      projected.set(input, { ...decision, field: input, reason: 'Design input for ' + role + '.' });
      if (
        rule.responsibility === 'provision-or-select' &&
        dependency.responsibility === 'resource-requirement'
      )
        alternatives.set(input, { slot: field, expected: labwareLabels.has(field) ? 'text' : 'labware' });
    }
  }
  const decisions = [...projected.values()];
  const requests = decisions.map(({ field }): AgentClarificationRequest => {
    const role = roles.get(field) ?? field;
    const issue = design.diagnostics.find((d) => d.slot === field && d.code === 'CLL_DECISION');
    const expected =
      issue && 'expected' in issue && typeof issue.expected === 'string'
        ? issue.expected
        : (op.args.get(role) ?? op.constraints.get(role));
    let label = role === 'finalWellVolumeUl' ? 'final well volume (µL)' : words(role);
    let prompt = 'For ' + operation + ', what should the design use for ' + label + '?';
    const semantics = op.parameters?.get(role);
    let suggestions =
      semantics?.responsibility === 'resource-requirement' ? (semantics.suggestions ?? []) : [];
    const states = requirements.get(field);
    const labwareLabel = labwareLabels.has(field);
    let shortLabel: string | undefined;
    if (states) {
      label = 'milestone';
      if (states.every((state) => state.perWell)) {
        prompt = 'When should each well contain ' + states.map((state) => state.text).join(' and ') + '?';
        if (serial) suggestions = ['At initial seeding', 'At compound addition'];
      } else {
        prompt =
          'When must the following be true in this design? ' +
          states.map((state) => state.text + (state.perWell ? ' per well' : '')).join(' and ');
      }
    } else if (column?.kind === 'unknown' && column.value === field) {
      label = 'source column';
      shortLabel = 'Source column';
      prompt =
        'Which column of ' +
        (libraryName || 'the source library') +
        ' should supply ' +
        (serial ? 'the dilution series' : 'this design') +
        '?';
    } else if (library?.kind === 'unknown' && library.value === field) {
      label = 'source library';
      prompt = 'Which library should supply ' + (serial ? 'the dilution series' : 'this design') + '?';
    } else if (channels?.kind === 'unknown' && channels.value === field) {
      label = 'pipette channels';
      prompt = 'How many channels does the pipette for ' + (serial ? series : 'this design') + ' have?';
    } else if (serial && role === 'target' && (expected === 'labware' || labwareLabel)) {
      shortLabel = fieldLabels.get(role);
      label = 'target plate';
      prompt = 'Which plate should receive ' + series + '?';
    } else if (serial && seriesQuestions.has(role)) {
      shortLabel = fieldLabels.get(role);
      prompt = seriesQuestions.get(role)!.replace('{series}', () => series);
    } else if (semantics?.responsibility === 'resource-requirement' && semantics.suggestions) {
      shortLabel = 'Destination plate format';
      prompt = 'Which destination plate format should the ' + operation + ' use?';
    } else if (semantics?.unit === 'uL' && expected === 'quantity') {
      shortLabel = 'Volume (µL)';
      prompt = 'What volume in µL should the ' + operation + ' use?';
    } else if (expected === 'labware' || labwareLabel) {
      prompt =
        'Which labware should the ' +
        operation +
        ' use' +
        (role === 'labware' ? '' : ' as the ' + label) +
        '?';
    }
    return {
      id: 'cll-' + design.revision + '-' + field,
      cllDecision: {
        revision: design.revision,
        field,
        role,
        ...(expected ? { expected } : {}),
        ...(alternatives.has(field) ? { existingTarget: alternatives.get(field)! } : {}),
        ...(labwareLabel ? { labwareLabel: true } : {}),
        ...(shortLabel ? { label: shortLabel } : {}),
        ...(states ? { group: states.every((state) => state.perWell) ? 'cells' : 'requirements' } : {}),
        ...(suggestions.length ? { suggestions } : {}),
      },
      entityType: label,
      kind: 'parameter',
      origin: 'harness',
      menuProvider: 'choice',
      options: [],
      prompt,
    };
  });
  return { summary, requests, decisions };
}
