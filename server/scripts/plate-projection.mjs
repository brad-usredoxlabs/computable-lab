// Use the browser's TypeScript projections without starting Vite or a browser.
// Only the app's extensionless relative imports and raw YAML need adaptation.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { planObjective } from '../src/cll/resolve.ts';

async function loadViewer() {
  const root = new URL('../../app/src/', import.meta.url).href;
  const hooks = registerHooks({
    resolve(id, ctx, next) {
      if (ctx.parentURL?.startsWith(root) && id.startsWith('.') && !/\.[^/]+$/.test(id.split('/').at(-1)))
        id += '.ts';
      return next(id, ctx);
    },
    load(url, ctx, next) {
      if (url.endsWith('.yaml?raw'))
        return {
          shortCircuit: true,
          format: 'module',
          source: 'export default ' + JSON.stringify(readFileSync(new URL(url), 'utf8')),
        };
      return next(url, ctx);
    },
  });
  try {
    const { draftPlate } = await import('../../app/src/event-editor/projects/cllPlate.ts');
    const { computeLabwareStates } = await import('../../app/src/graph/lib/eventGraph.ts');
    const { alphaRowLabels } = await import('../../app/src/types/labware.ts');
    return { draftPlate, computeLabwareStates, alphaRowLabels };
  } finally {
    hooks.deregister();
  }
}
const { draftPlate, computeLabwareStates, alphaRowLabels } = await loadViewer();

function validateGrid(rows, columns) {
  if (![rows, columns].every((n) => Number.isInteger(n) && n > 0) || rows > 32 || columns > 48)
    throw Error('Expected a plate grid up to 32 × 48.');
}

function grid(name, rows, columns, well) {
  validateGrid(rows, columns);
  const wells = {};
  for (const row of alphaRowLabels(rows)) for (let c = 1; c <= columns; c++) wells[row + c] = well(row + c);
  return { name, rows, columns, wells };
}

async function design(source, options) {
  const { resolveSource, resolutionContext } = await import('./cll-resolution.mjs');
  const result = resolveSource(source, resolutionContext(options));
  const choices = result.objectives.filter(
    (o) => o.design.kind === 'design' && (!options.name || options.name === o.objective),
  );
  if (choices.length !== 1) throw Error('Select one CLL design with --name.');
  const o = choices[0];
  const { review } = planObjective(o);
  const plate = draftPlate({ statement: o.design, review });
  if (!plate)
    throw Error('Layout pending. ' + (review.stageBlockers.layout.join(' ') || 'No plate layout available.'));
  const points = plate.reference.inspection.points;
  return {
    ...grid(plate.name, plate.rows, plate.columns, (id) =>
      points.has(id) ? { state: 'Planned', point: points.get(id) } : { state: 'Unassigned' },
    ),
    mode: 'Design',
    at: o.objective,
  };
}

async function synthetic(alias, at) {
  const { fixture } = await import('./cll-fixture.mjs');
  const t = fixture.tables.find(
    (t) => t.name === 'positions' && t.argument === alias && t.asOf === (at === 'current' ? undefined : at),
  );
  if (!t) throw Error('Unknown fixture or snapshot. Try @plate or @prior_plate.');
  const positions = new Map(t.rows.map((r) => [r.values.id, r.values]));
  const size = (field) => 1 + Math.max(...t.rows.map((r) => Number(r.values[field])));
  return {
    ...grid(alias, size('row_index'), size('column_index'), (id) => {
      const p = positions.get(id);
      return p ? { state: p.occupied ? 'Occupied' : 'Empty', unused: p.unused } : { state: 'Unknown' };
    }),
    mode: 'Fixture',
    at: at ?? 'current',
  };
}

function replay(graph, alias, at) {
  const { events, labwares } = structuredClone(graph);
  if (!Array.isArray(events) || !Array.isArray(labwares))
    throw Error('Expected an event graph with events and labwares.');
  const plates = labwares.filter((l) => l.addressing?.type === 'grid');
  const choices = plates.filter((l) => !alias || l.name === alias || l.labwareId === alias);
  if (choices.length !== 1)
    throw Error(
      'Select one plate by name or ID. Available plates: ' +
        plates.map((l) => l.name || l.labwareId).join(', '),
    );
  const plate = choices[0];
  const { rows, columns, rowLabels, columnLabels } = plate.addressing;
  if (new Set(labwares.map((l) => l.labwareId)).size !== labwares.length || !plate.labwareId)
    throw Error('Missing or duplicate labware ID.');
  validateGrid(rows, columns);
  const letters = alphaRowLabels(rows);
  const numbers = Array.from({ length: columns }, (_, i) => String(i + 1));
  if (
    (rowLabels && JSON.stringify(rowLabels) !== JSON.stringify(letters)) ||
    (columnLabels && JSON.stringify(columnLabels.map(String)) !== JSON.stringify(numbers))
  )
    throw Error('Expected standard plate labels starting at A1.');
  plate.addressing = { ...plate.addressing, rowLabels: letters, columnLabels: numbers };
  let end = events.length - 1;
  if (at) {
    end = events.findIndex((e) => e.eventId === at);
    if (end < 0) end = events.findLastIndex((e) => (e.planOrigin?.stepId ?? e.stepId) === at);
    if (end < 0) throw Error('Unknown event or step ID: ' + at);
  }
  const prefix = events.slice(0, end + 1);
  const seen = new Set();
  for (const event of prefix) {
    if (typeof event.eventId !== 'string' || !event.eventId || seen.has(event.eventId) || !event.details)
      throw Error('Expected unique event IDs and event details.');
    seen.add(event.eventId);
    const { volume, volumeUl } = event.details;
    // The browser projection consumes normalized microliters.
    if (
      volume &&
      (!['uL', 'µL', 'μL'].includes(volume.unit) || !Number.isFinite(volume.value) || volume.value < 0)
    )
      throw Error('Expected a normalized volume in µL for ' + event.eventId);
    if (volume == null && Number.isFinite(volumeUl) && volumeUl >= 0)
      event.details.volume = { value: volumeUl, unit: 'uL' };
    if (event.event_type === 'add_material' && !event.details.volume)
      throw Error('Pending volume for ' + event.eventId + '. Choose an earlier event with --at.');
  }
  const states = computeLabwareStates(prefix, new Map(labwares.map((l) => [l.labwareId, l]))).get(
    plate.labwareId,
  );
  const projection = grid(plate.name || plate.labwareId, rows, columns, (id) => {
    const w = states?.get(id);
    if (!w) return { state: 'Unassigned' };
    return {
      state: w.harvested ? 'Harvested' : w.volume_uL > 0 || w.materials.length ? 'Occupied' : 'Empty',
      volumeUl: w.volume_uL,
      materials: w.materials.map((m) => m.materialRef || 'Unknown'),
      history: w.eventHistory,
    };
  });
  for (const id of states?.keys() ?? [])
    if (!Object.hasOwn(projection.wells, id)) throw Error('Out-of-grid well: ' + id);
  return {
    ...projection,
    mode: 'Event projection',
    at: at ?? prefix.at(-1)?.eventId ?? 'initial',
    labwareId: plate.labwareId,
  };
}

export async function plateSource(file, alias, options) {
  if (!file && options.fixture) return (at) => synthetic(alias ?? options.name ?? 'plate', at);
  if (!file)
    throw Error(
      'Supply a local event graph or CLL file. Use --file PATH with @plate, or --fixture for synthetic data.',
    );
  const source = readFileSync(file === '-' ? 0 : file, 'utf8');
  if (/\.cll$/i.test(file) || (file === '-' && /^\s*(?:--(?!-)|USE\s|OPEN\s|DESIGN\s)/i.test(source))) {
    return (at) => {
      if (at) throw Error('CLL design files have no event history.');
      return design(source, { ...options, name: alias ?? options.name });
    };
  }
  const graph = parse(source);
  return (at) => replay(graph?.payload ?? graph ?? {}, alias ?? options.name, at);
}
