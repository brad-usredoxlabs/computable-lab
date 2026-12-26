import { object } from '../../revisions/RecordRevisionService.js';
import { parseVolume, trackRunningComposition, type PlateEventLike } from './eventReducers.js';
import { volumeUnitDefinition } from '../derive/quantityLexicon.js';
type Step = { protocolId: string; revisionId: string; stepId: string };
export type Fact = {
  kind: 'protocol' | 'well' | 'expected';
  label: string;
  unit?: string;
  value?: number;
  eventId?: string;
  labwareId?: string;
  wellId?: string;
  quote?: string;
  parameter?: string;
  automatic: boolean;
};
const rows = (v: unknown) => (Array.isArray(v) ? v.map(object) : []);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const symbol = (s: string) => volumeUnitDefinition(s)?.unit ?? s;

// Consume a complete ratio as one fact. Its denominator cannot also supply a volume.
export function stepFacts(quote: string): Fact[] {
  const facts: Fact[] = [];
  const number = String.raw`[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
  const unit = '[a-zA-Zµμ]+';
  const pattern = new RegExp(
    String.raw`(?<![\w.,–-])(${number})\s*(${unit})(?:\s*(?:per\b|/)\s*(?:(${number})\s*)?(${unit}))?(?![\w/])`,
    'gi',
  );
  for (const match of quote.matchAll(pattern)) {
    const [label, n, u, d, v] = match;
    const before = quote.slice(0, match.index);
    const after = quote.slice(match.index! + label!.length);
    // A range, uncertainty or truncated compound unit is not a single fixed value.
    if (
      /(?:[<>±~≈≤≥]|[0-9]\s*(?:to|[-–—]))\s*$/i.test(before) ||
      /^\s*(?:[±*/^]|[-–—]\s*\d|to\s+\d)/i.test(after)
    )
      continue;
    const denominator = Number((d ?? '1').replaceAll(',', ''));
    if (!(denominator > 0)) continue;
    const value = Number(n!.replaceAll(',', '')) / denominator;
    const unit = symbol(u!) + (v ? '/' + symbol(v) : '');
    if (Number.isFinite(value) && !facts.some((f) => f.label === label))
      facts.push({ kind: 'protocol', label: label!, unit, value, quote, automatic: true });
  }
  return facts;
}

export function graphFacts(graph: Record<string, unknown>, step?: Step) {
  const facts: Fact[] = [],
    warnings: string[] = [];
  const events: PlateEventLike[] = [];
  const labwares = new Map(rows(graph.labwares).map((l) => [String(l.labwareId), l]));
  const key = (labware: string, well: string) => JSON.stringify([labware, well]);
  const locations = (id: unknown, wells: unknown) => {
    if (typeof id !== 'string' || !labwares.has(id)) return [];
    const list = strings(wells);
    if (!list.length && object(labwares.get(id)?.addressing).type === 'single') list.push('1');
    return list.map((w) => key(id, w));
  };
  let incomplete = false;
  for (const e of rows(graph.events)) {
    const type = String(e.event_type),
      d = object(e.details),
      origin = object(e.planOrigin),
      out = object(origin.output);
    if (type === 'read' && out.kind === 'measurement' && typeof e.eventId === 'string') {
      const linked =
        !!step &&
        origin.protocolId === step.protocolId &&
        origin.revisionId === step.revisionId &&
        strings(out.consumerStepIds).includes(step.stepId);
      facts.push({
        kind: 'expected',
        eventId: e.eventId,
        label: [origin.stepId, out.name, e.eventId].filter(Boolean).join(' · '),
        ...(typeof out.unit === 'string' && out.unit ? { unit: out.unit } : {}),
        automatic: linked && !!out.unit,
      });
      continue;
    }
    if (['read', 'move_labware', 'mix', 'incubate', 'note', 'pause'].includes(type)) continue;
    const wells = locations(d.labwareId ?? e.labwareId, d.wells ?? (d.well ? [d.well] : undefined));
    if (type === 'transfer') {
      const src = object(d.source),
        dest = object(d.target);
      const from = locations(
        src.labwareInstanceId ?? d.source_labwareId ?? d.source_labware,
        src.wells ?? d.source_wells ?? d.sourceWells,
      );
      const to = locations(
        dest.labwareInstanceId ?? d.dest_labwareId ?? d.destination_labware,
        dest.wells ?? d.dest_wells ?? d.destWells,
      );
      const amount = d.transferVolumeUl ?? d.transfer_volume_uL ?? parseVolume(d);
      if (
        from[0] === to[0] ||
        !Number.isFinite(amount) ||
        from.length !== 1 ||
        to.length !== 1 ||
        typeof amount !== 'number' ||
        !(amount > 0)
      )
        incomplete = true;
      else
        events.push({
          event_type: type,
          details: { source_wells: from, dest_wells: to, transferVolumeUl: amount },
        });
    } else if (
      ['add_material', 'dilute', 'discard', 'decant', 'discard_supernatant', 'remove_supernatant'].includes(
        type,
      ) &&
      wells.length
    ) {
      // Project volume only. The composition reducer for additions requires an independent concentration.
      events.push({ event_type: type === 'add_material' ? 'dilute' : type, details: { ...d, wells } });
    } else incomplete = true;
  }
  const states = trackRunningComposition({ events });
  if ([...states.values()].some((s) => s.dirty || !Number.isFinite(s.volume_ul))) incomplete = true;
  for (const [address, state] of states) {
    if (state.dirty || !Number.isFinite(state.volume_ul) || !(state.volume_ul > 0)) continue;
    const [labwareId, wellId] = JSON.parse(address) as [string, string];
    facts.push({
      kind: 'well',
      labwareId,
      wellId,
      label:
        String(labwares.get(labwareId)?.name ?? labwareId) +
        ' · ' +
        wellId +
        (incomplete ? ' · partial history' : ''),
      value: state.volume_ul,
      unit: 'uL',
      automatic: !incomplete,
    });
  }
  if (facts.some((f) => f.kind === 'expected' && !f.unit))
    warnings.push(
      'A planned measurement has no declared unit. Choose its input explicitly. CL checks the unit when the measurement arrives.',
    );
  if (incomplete)
    warnings.push(
      'Some events have incomplete or unsupported volume changes. Check any suggested well volume before selecting it.',
    );
  return { facts, warnings };
}
