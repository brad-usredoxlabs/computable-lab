import { z } from 'zod';
import type { ToolDefinition, LabwareSummary } from '../ai/types.js';
import { rowLabelToIndex } from '../ai/wellRange.js';
import { coordinate, observation, type PlateInspection } from './plateInspection.js';
import type { CllDesign } from '../cll/chat.js';

const id = z.string().min(1).max(512);
const address = z.string().trim().toUpperCase().regex(coordinate);
const offset = z.number().int().min(0).max(1536).default(0);
const page = <T>(items: T[], start: number) => ({
  total: items.length,
  items: items.slice(start, start + 32),
  nextOffset: start + 32 < items.length ? start + 32 : null,
});
const unique = <T>(items: T[], key: (item: T) => string) => new Set(items.map(key)).size === items.length;

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): ToolDefinition {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', additionalProperties: false, properties, required },
    },
  };
}
const plateId = { type: 'string', description: 'Plate ID from list_plates. Optional for one plate.' };
const paging = { type: 'integer', minimum: 0, description: 'Use nextOffset for the next page.' };
const tools = [
  tool('list_plates', 'List the current editor plates and associated library selection.', { offset: paging }),
  tool('inspect_plate', 'Read dimensions and well assignments including source identities.', {
    plateId,
    offset: paging,
  }),
  tool(
    'inspect_well',
    'Read the calculated contents of one destination well.',
    { plateId, well: { type: 'string', description: 'Well address, e.g. C3' } },
    ['well'],
  ),
  tool(
    'inspect_library',
    'List available source maps, or read entries from a map by ID. Optional column filter.',
    { mapId: { type: 'string' }, column: { type: 'integer', minimum: 1 }, offset: paging },
  ),
];

function reader(view: PlateInspection, kind: 'draft' | 'deck') {
  const { plates, library } = view;
  if (
    !unique(plates, (p) => p.id) ||
    plates.some((p) => !unique(p.wells, (w) => w.well) || !unique(p.assignments ?? [], (a) => a.well))
  )
    return;
  if (
    library &&
    (!unique(library.maps, (m) => m.id) || library.maps.some((m) => !unique(m.entries, (e) => e.well)))
  )
    return;
  const selected = library?.maps.find((m) => m.id === library.selectedId);
  const summary = library && {
    name: library.name,
    mapCount: library.maps.length,
    selectedId: selected?.id ?? null,
    selectedTitle: selected?.title,
    column: library.column,
    notice: library.status,
  };
  const catalogue = plates.map((p) => ({
    id: p.id,
    name: p.name,
    rows: p.rows,
    columns: p.columns,
    assigned: p.assignments?.length,
    computed: p.wells.length,
  }));
  const entries = new Map(selected?.entries.map((e) => [e.well, e]));
  // A source coordinate identifies a position, not the map containing it.
  const sourceChoice = !selected && library && library.maps.length > 1
    ? { requiresChoice: 'choose_source_map' as const }
    : {};
  const available = library ? tools : tools.slice(0, 3);
  function read(name: string, args: unknown) {
    const invalid = { status: 'invalid_arguments' };
    if (name === 'list_plates') {
      const q = z.object({ offset }).strict().safeParse(args);
      return q.success ? { kind, library: summary, ...page(catalogue, q.data.offset) } : invalid;
    }
    if (name === 'inspect_library' && library) {
      const q = z
        .object({ mapId: id.optional(), column: z.number().int().min(1).max(99).optional(), offset })
        .strict()
        .safeParse(args);
      if (!q.success) return invalid;
      const { mapId, column, offset: start } = q.data;
      if (!mapId && column === undefined)
        return {
          library: summary,
          ...page(
            library.maps.map((m) => ({ id: m.id, title: m.title, positions: m.entries.length })),
            start,
          ),
        };
      const map = mapId ? library.maps.find((m) => m.id === mapId) : selected;
      if (!map) return { status: mapId ? 'unknown_map' : 'choose_source_map', library: summary };
      const rows = map.entries.filter((e) => !column || Number(e.well.replace(/^[A-Z]+/, '')) === column);
      return { mapId: map.id, title: map.title, selected: map === selected, ...page(rows, start) };
    }
    const q =
      name === 'inspect_well'
        ? z.object({ plateId: id.optional(), well: address }).strict().safeParse(args)
        : z.object({ plateId: id.optional(), offset }).strict().safeParse(args);
    if (!q.success || !['inspect_plate', 'inspect_well'].includes(name)) return invalid;
    const p = q.data.plateId
      ? plates.find((item) => item.id === q.data.plateId)
      : plates.length === 1
        ? plates[0]
        : undefined;
    if (!p) return { status: q.data.plateId ? 'unknown_plate' : 'choose_plate' };
    const assignments = p.assignments ?? p.wells.map((w) => ({ well: w.well, sourceWell: undefined }));
    const describe = (a: (typeof assignments)[number]) => ({
      ...a,
      source: a.sourceWell ? entries.get(a.sourceWell) : undefined,
    });
    const info = { kind, plateId: p.id, library: summary };
    if ('offset' in q.data) {
      const result = page(assignments, q.data.offset);
      return {
        ...info,
        ...(result.items.some(a => a.sourceWell) ? sourceChoice : {}),
        rows: p.rows, columns: p.columns, ...result, items: result.items.map(describe),
      };
    }
    const well = q.data.well;
    const letters = well.match(/^[A-Z]+/)![0];
    if (rowLabelToIndex(letters) >= p.rows || Number(well.slice(letters.length)) > p.columns)
      return { well, status: 'outside_plate' };
    const assignment = assignments.find((a) => a.well === well);
    const state = p.wells.find((w) => w.well === well);
    return {
      ...info,
      ...(assignment?.sourceWell ? sourceChoice : {}),
      ...(assignment ? describe(assignment) : {}),
      ...state,
      well,
      status: state
        ? 'calculated_' + kind
        : assignment
          ? 'composition_pending'
          : kind === 'deck'
            ? 'empty'
            : 'unassigned',
    };
  }
  // Include the current selection in the initial observation, even when the
  // model hasn't issued a tool call yet. Other maps remain on demand.
  const selection =
    selected && library?.column ? read('inspect_library', { column: Number(library.column) }) : undefined;
  // Derive choices from the validated editor snapshot, never from answer text.
  function choice(status: string) {
    if (status === 'choose_source_map' && !selected && library?.maps.length)
      return {
        inspectionChoice: 'sourceMap' as const,
        entityType: 'source map',
        options: library.maps.map(({ id, title }) => ({ id, label: title })),
      };
    if (status === 'choose_plate' && plates.length)
      return {
        inspectionChoice: 'plate' as const,
        entityType: 'plate',
        options: plates.map(({ id, name }) => ({ id, label: plates.some(p => p.id !== id && p.name === name) ? name + ' (' + id + ')' : name })),
      };
    return undefined;
  }
  // A selection already made in the viewer needs a receipt, not a new design.
  function selectionSummary(mapId: string) {
    if (!selected || selected.id !== mapId) return;
    const wells = new Set<string>();
    for (const plate of plates)
      for (const assignment of plate.assignments ?? [])
        if (assignment.sourceWell) wells.add(assignment.sourceWell);
    const positions = [...wells].slice(0, 32).map(well =>
      well + ' · ' + (entries.get(well)?.name || 'No mapped name'));
    if (wells.size > positions.length) positions.push('… and ' + (wells.size - positions.length) + ' more positions.');
    return ['Draft source map · ' + selected.title, ...positions].join('\n');
  }
  return { tools: available, read, choice, selectionSummary, catalogue: { ...read('list_plates', {}), selection } };
}

export function draftInspection(raw: unknown, messageId: string, design?: CllDesign) {
  const result = z.object({ messageId: z.literal(messageId), inspection: observation }).safeParse(raw);
  if (!result.success) return;
  const view = result.data.inspection;
  if (view.sourceDigest !== design?.sourceDigest) return;
  if (design) {
    const layout = design.review.layout;
    if (
      !design.review.readiness.layout ||
      !layout ||
      view.plates.length !== 1 ||
      view.plates[0]?.rows !== layout.rows ||
      view.plates[0]?.columns !== layout.columns
    )
      return;
  }
  return reader(view, 'draft');
}

export function deckInspection(raw: unknown, labwares: LabwareSummary[]) {
  const parsed = observation.safeParse(raw);
  if (!parsed.success || !parsed.data.plates.length || parsed.data.library || parsed.data.sourceDigest)
    return;
  if (
    !parsed.data.plates.every((p) =>
      labwares.some((l) => l.labwareId === p.id && l.rows === p.rows && l.columns === p.columns),
    )
  )
    return;
  return reader(parsed.data, 'deck');
}
