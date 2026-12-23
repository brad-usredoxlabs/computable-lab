// Offline design inventory. Matching spellings are candidates, never dispatch rules.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const yaml = path => parse(read('schema/' + path + '.yaml'));
const check = process.argv.includes('--check');
const document = read('specifications/computable-lab-language-inventory.md');
const paths = [...new Set([...document.matchAll(/`((?:schema|app|server)\/[\w./-]+\.(?:yaml|ts|tsx))`/g)].map(m => m[1]))].sort();
for (const path of paths) {
  const text = read(path);
  if (path.endsWith('.yaml')) assert.ok(parse(text), path);
}

const vocab = yaml('scientist-intent/scientist-intent-vocabulary').verbs;
const surfaces = yaml('registry/surfaces/surfaces').surfaces;
const passes = yaml('registry/compile-pipelines/scientist-intent-compile').passes;
const ids = {
  verbs: vocab.map(v => v.name),
  mirror: yaml('workflow/scientist-intent.schema').$defs.actionVerb.enum,
  operations: yaml('registry/operations').operations.map(o => o.id),
  mappings: yaml('registry/verb-action-map').mappings.map(m => m.verb),
  standalone: yaml('workflow/events/plate-event.schema').properties.event_type.enum,
  embedded: yaml('workflow/event-graph.schema').$defs.PlateEvent.properties.event_type.enum,
  surfaces: surfaces.map(s => s.id),
  passes: passes.map(p => p.id),
};
for (const [name, entries] of Object.entries(ids)) {
  assert.ok(entries.length && entries.every(id => typeof id === 'string' && id.length), name);
  assert.equal(new Set(entries).size, entries.length, 'Duplicate ID in ' + name);
}
assert.deepEqual(ids.verbs, ids.mirror, 'Ordered wire mirror drifted from vocabulary');
const lineage = yaml('query/graph-query.schema').$defs.LineageQuery;
assert.equal(lineage.properties.op.const, 'lineage');
assert.deepEqual([...lineage.required].sort(), ['direction', 'object', 'op']);
assert.deepEqual(lineage.properties.direction.enum, ['up', 'down']);
const project = surfaces.find(s => s.id === 'project');
assert.ok(project.chatNavigation.editorNames.includes('plate layout'));
assert.equal(project.params.studyId, 'project');
assert.equal(project.path, '/project/:studyId');
const pattern = vocab.find(v => v.name === 'serial_dilution');
assert.equal(pattern.class, 'pattern');
assert.equal(pattern.args.find(a => a.name === 'source').domain, 'labware');
for (const id of ['resolve_nouns', 'expand_protocol_intent_patterns', 'validate']) {
  assert.ok(ids.passes.includes(id), 'Missing pipeline stage ' + id);
}

function compare(left, right) {
  const a = ids[left], b = ids[right];
  return {
    shared: a.filter(x => b.includes(x)).length,
    [left + 'Only']: a.filter(x => !b.includes(x)).sort(),
    [right + 'Only']: b.filter(x => !a.includes(x)).sort(),
  };
}
const inventory = {
  sources: paths,
  counts: Object.fromEntries(Object.entries(ids).map(([key, list]) => [key, list.length])),
  actionNames: compare('verbs', 'operations'),
  ontologyNames: compare('verbs', 'mappings'),
  eventNames: compare('embedded', 'standalone'),
  patternInputs: pattern.args.map(a => a.name),
};
if (check) {
  const match = document.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(match, 'Missing inventory snapshot');
  const { sources, ...summary } = inventory;
  assert.deepEqual(summary, JSON.parse(match[1]), 'Review inventory changes before updating the snapshot');
  console.log('CLL contract inventory verified against ' + sources.length + ' source files.');
} else {
  console.log(JSON.stringify(inventory, null, 2));
}
