import { parseArgs, stripVTControlCharacters } from 'node:util';
import { emitKeypressEvents } from 'node:readline';
import { plateSource } from './plate-projection.mjs';

const help = `cll plate · offline plate viewer
  cll plate show FILE [--name PLATE] [--by state|material|volume] [--at ID] [-i]
  cll plate inspect FILE WELL [--name PLATE] [--at ID]
  cll plate diff FILE --from ID --to ID [--name PLATE]

Use a CLL design, a JSON/YAML event graph, or - for stdin.
@NAME --file FILE selects a plate by name or ID. Use --fixture @plate for a demo.
ID is an event ID or step ID (through its last event). The default is the final event.
Use --format json for structured output, --no-color for plain text.
Interactive mode uses arrows to inspect, m to switch overlays and q to exit.`;

const clean = (value) =>
  String(value).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ');
const volume = (n) => String(Number(n.toPrecision(3)));
const symbols = {
  Occupied: ['●', 96],
  Empty: ['○', 37],
  Unassigned: ['·', 90],
  Unknown: ['?', 93],
  Harvested: ['×', 95],
  Added: ['+', 92],
  Removed: ['−', 91],
  Changed: ['~', 93],
  Unchanged: ['·', 90],
};
const overlays = ['state', 'material', 'volume'];

function compare(before, after) {
  const wells = {};
  const active = (w) => ['Occupied', 'Planned'].includes(w.state);
  for (const [id, well] of Object.entries(after.wells)) {
    const old = before.wells[id];
    const contents = ({ history, ...rest }) => JSON.stringify(rest);
    const state =
      contents(old) === contents(well)
        ? 'Unchanged'
        : active(old) === active(well)
          ? 'Changed'
          : active(well)
            ? 'Added'
            : 'Removed';
    wells[id] = { state, before: old, after: well };
  }
  return { ...after, mode: 'Changes', wells, from: before.at };
}

function detail(id, w) {
  if (w.before)
    return id + '  ' + w.state + '  ' + detail('', w.before).trim() + ' → ' + detail('', w.after).trim();
  return [
    id,
    w.state,
    w.point && 'point ' + w.point,
    w.volumeUl !== undefined && volume(w.volumeUl) + ' µL',
    w.materials?.map(clean).join(' + '),
    w.unused !== undefined && 'unused ' + (typeof w.unused === 'boolean' ? w.unused : 'unknown'),
    w.history?.length && 'events ' + w.history.map(clean).join(' → '),
  ]
    .filter(Boolean)
    .join('  ');
}

export function renderPlate(
  plate,
  { by = 'state', color = false, width = 100, height = Infinity, cursor } = {},
) {
  const paint = (s, code) => (color ? '\x1b[' + code + 'm' + s + '\x1b[0m' : s);
  const cells = new Map(),
    legend = new Map(),
    groups = new Map();
  const colors = [96, 93, 95, 92, 94, 91];
  let size = String(plate.columns).length;
  for (const [id, well] of Object.entries(plate.wells)) {
    let [text, code] = symbols[well.state] ?? ['?', 93];
    let label = well.state;
    if (by === 'volume' && well.volumeUl !== undefined) {
      text = volume(well.volumeUl);
      label = null;
    } else if (by === 'material' && well.materials?.length) {
      const names = well.materials.map(clean).sort();
      label = names.join(' + ');
      const identity = JSON.stringify(names);
      if (!groups.has(identity)) groups.set(identity, groups.size);
      const index = groups.get(identity);
      text = 'M' + (index + 1);
      code = colors[index % colors.length];
    } else if (by !== 'state' && !['Unassigned', 'Empty'].includes(well.state)) {
      text = '?';
      code = 93;
      label = 'Unknown';
    } else if (well.point) {
      text = String(well.point);
      code = colors[(well.point - 1) % colors.length];
      label = 'Planned point';
    }
    if (label) {
      const key = well.point && by === 'state' ? '#' : text;
      legend.set(key, paint(key, code) + ' ' + label);
    }
    size = Math.max(size, text.length);
    cells.set(id, { text, code });
  }
  const header = [
    clean(plate.name),
    plate.rows + ' × ' + plate.columns,
    plate.mode,
    (plate.from ? clean(plate.from) + ' → ' : '') + clean(plate.at),
    by === 'volume' ? 'Volume (µL)' : by === 'material' ? 'Materials' : '',
  ].filter(Boolean);
  const title = header.join('  ·  ');
  const lines = [paint(cursor ? title.slice(0, width - 1) : title, 1)];
  const perLine = Math.max(1, Math.floor((width - 3) / (size + 1)));
  const labels = [...new Set([...cells.keys()].map((id) => id.replace(/\d+$/, '')))];
  // Keep the selected well on screen even for 384- and 1536-well plates.
  const pageRows = Math.max(1, height - 10);
  const focus = cursor && Math.floor([...cells.keys()].indexOf(cursor) / plate.columns);
  const focusColumn = cursor && Number(cursor.replace(/^\D+/, ''));
  const top = cursor ? Math.max(0, Math.min(focus - Math.floor(pageRows / 2), labels.length - pageRows)) : 0;
  for (let start = 1; start <= plate.columns; start += perLine) {
    if (cursor && (focusColumn < start || focusColumn >= start + perLine)) continue;
    const cols = Array.from({ length: Math.min(perLine, plate.columns - start + 1) }, (_, i) => start + i);
    lines.push('', '   ' + cols.map((c) => String(c).padStart(size)).join(' '));
    for (const row of labels.slice(top, top + pageRows)) {
      lines.push(
        row.padStart(2) +
          ' ' +
          cols
            .map((c) => {
              const id = row + c;
              const { text, code } = cells.get(id);
              return cursor === id
                ? '\x1b[7;1m' + text.padStart(size) + '\x1b[0m'
                : paint(text.padStart(size), code);
            })
            .join(' '),
      );
    }
  }
  let line = '';
  lines.push('');
  for (const item of legend.values()) {
    if (line && stripVTControlCharacters(line + item).length + 3 > width) {
      lines.push(line);
      line = '';
    }
    line += (line ? '   ' : '') + item;
  }
  if (line) lines.push(line);
  if (cursor) {
    if (lines.length > height - 5) lines.splice(height - 6, lines.length, '…');
    lines.push('', detail(cursor, plate.wells[cursor]).slice(0, width - 1));
  }
  return lines.join('\n');
}

async function interact(plate, options) {
  const input = process.stdin,
    output = process.stdout;
  if (!input.isTTY || !output.isTTY || process.env.TERM === 'dumb')
    throw Error('Interactive mode needs a terminal.');
  const ids = Object.keys(plate.wells);
  let row = 0,
    column = 0;
  const draw = () => {
    const cursor = ids[row * plate.columns + column];
    output.write(
      '\x1b[H\x1b[2J' +
        renderPlate(plate, { ...options, cursor, width: output.columns || 80, height: output.rows || 24 }) +
        '\n\nArrows  Inspect     m  Overlay     q  Quit\n',
    );
  };
  emitKeypressEvents(input);
  const wasRaw = input.isRaw;
  input.setRawMode(true);
  output.write('\x1b[?1049h\x1b[?25l');
  try {
    await new Promise((resolve) => {
      function keypress(_, key) {
        if (!key) return;
        if (['q', 'escape'].includes(key.name) || (key.ctrl && key.name === 'c')) {
          input.off('keypress', keypress);
          resolve();
          return;
        }
        if (key.name === 'm') options.by = overlays[(overlays.indexOf(options.by) + 1) % overlays.length];
        if (key.name === 'up' && row) row--;
        if (key.name === 'down' && row + 1 < plate.rows) row++;
        if (key.name === 'left' && column) column--;
        if (key.name === 'right' && column + 1 < plate.columns) column++;
        draw();
      }
      input.on('keypress', keypress);
      output.on('resize', draw);
      draw();
    });
  } finally {
    output.off('resize', draw);
    output.write('\x1b[?25h\x1b[?1049l');
    input.setRawMode(wasRaw);
    input.pause();
  }
}

export async function plateCommand(args) {
  const {
    values: v,
    positionals: [action, target, well, ...rest],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...Object.fromEntries(
        ['name', 'by', 'file', 'format', 'at', 'from', 'to', 'bindings'].map((k) => [k, { type: 'string' }]),
      ),
      ref: { type: 'string', multiple: true },
      fixture: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      interactive: { type: 'boolean', short: 'i' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (v.help || !action) return console.log(help);
  if (
    !['show', 'inspect', 'diff'].includes(action) ||
    rest.length ||
    (action === 'inspect') !== !!well ||
    (v.file && target && !target.startsWith('@')) ||
    (target?.startsWith('@') && v.name) ||
    (v.format && !['text', 'json'].includes(v.format)) ||
    (v.by && !overlays.includes(v.by)) ||
    (action !== 'show' && (v.by || v.interactive)) ||
    (v.interactive && v.format === 'json') ||
    (action === 'diff' ? !v.from || !v.to || v.at : v.from || v.to)
  )
    throw Error('Invalid plate arguments. See cll plate --help.');
  const alias = target?.startsWith('@') ? target.slice(1) : undefined;
  const file = v.file ?? (alias === undefined ? target : undefined);
  if (alias === '' || (v.interactive && file === '-')) throw Error('Select a named plate or local file.');
  const load = await plateSource(file, alias, v);
  const plate = action === 'diff' ? compare(await load(v.from), await load(v.to)) : await load(v.at);
  const id = well?.toUpperCase();
  if (id && !Object.hasOwn(plate.wells, id)) throw Error('Well outside this plate: ' + id);
  if (v.format === 'json') {
    const { wells, ...meta } = plate;
    return console.log(JSON.stringify(id ? { ...meta, well: id, ...wells[id] } : plate, null, 2));
  }
  if (id)
    return console.log(
      clean(plate.name) + ' · ' + plate.mode + ' · ' + clean(plate.at) + '\n' + detail(id, plate.wells[id]),
    );
  const options = {
    by: v.by ?? 'state',
    color: process.stdout.isTTY && !v['no-color'] && !process.env.NO_COLOR && process.env.TERM !== 'dumb',
    width: process.stdout.columns || 100,
  };
  if (v.interactive) return interact(plate, options);
  console.log(renderPlate(plate, options));
}
