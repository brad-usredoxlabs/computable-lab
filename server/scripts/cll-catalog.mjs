import { componentInventory, installedBundles } from '../src/compiler/bundles.ts';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import Ajv from 'ajv/dist/2020.js';
import { createCatalog } from '../src/cll/catalog.ts';
import { creationContracts, operationContracts, describeWrite } from '../src/cll/source.ts';
import { readKinds, describeKind } from '../src/cll/readKinds.ts';
import { CatalogError } from '../src/cll/catalog.ts';
import { parseCll } from '../src/cll/index.ts';

const read = (path) => parse(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));

// No CLI flag, source statement or working directory can replace this publication.
export function loadCatalogSources(load = read) {
  const ajv = new Ajv({ strict: false });
  function checked(file, schema) {
    const doc = load(file);
    if (!ajv.validate(load(schema), doc)) throw new Error('Invalid installed catalog declaration: ' + file);
    return doc;
  }
  const manifest = checked('schema/language/catalog.yaml', 'schema/language/catalog.schema.yaml');
  const schemas = Object.create(null);
  for (const [alias, path] of Object.entries(manifest.types)) {
    parseCll('DESCRIBE TYPE ' + alias + ';');
    const schema = load('schema/' + path);
    if (!schema.$id || !schema.properties) throw new Error('Missing published schema identity or properties');
    schemas[alias] = schema;
  }
  const vocabulary = checked(
    'schema/scientist-intent/scientist-intent-vocabulary.yaml',
    'schema/scientist-intent/scientist-intent-vocabulary.schema.yaml',
  );
  const graph = checked(
    'config/agent/composable-graph-query.yaml',
    'schema/query/composable-graph-catalog.schema.yaml',
  );
  const registry = load('schema/registry/operations.yaml');
  for (const id of [
    ...manifest.operations.verbs,
    ...manifest.operations.registry.map((k) => 'registry_' + k),
  ]) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) throw new Error('Unspellable catalog operation');
    parseCll('DESCRIBE OPERATION ' + id + ';');
  }
  const intentSchemaId = load('schema/workflow/scientist-intent.schema.yaml').$id;
  return {
    get components() {
      return componentInventory();
    },
    manifest,
    bundles: installedBundles().list(),
    schemas,
    vocabulary,
    registry,
    graph,
    intentSchemaId,
    contracts: operationContracts({ manifest, vocabulary }),
    creations: creationContracts(manifest, load),
  };
}

export function queryPublicCatalog(document) {
  const sources = loadCatalogSources();
  const catalog = createCatalog(sources, () => true);
  return document.statements.map((s, statement) => {
    if (s.kind === 'inspect' && s.command === 'SHOW' && s.topic === 'WRITABLE')
      return {
        statement,
        kind: 'writable',
        entries: [...sources.creations].map(([name, c]) => describeWrite(name, c)),
      };
    if (s.kind === 'inspect' && s.command === 'SHOW' && s.topic === 'KINDS')
      return {
        statement,
        kind: 'kind',
        entries: readKinds().map(({ kind, table, terms }) => ({ kind, table, terms })),
      };
    if (s.kind === 'inspect' && s.command === 'DESCRIBE' && s.topic === 'KIND') {
      const entry = describeKind(s.target);
      if (!entry) throw new CatalogError('CLL_UNAVAILABLE', 'Unknown published kind.', s.span);
      const contract = sources.creations.get(entry.name);
      return {
        statement,
        kind: 'kind',
        entries: [{ ...entry, write: contract ? describeWrite(entry.name, contract) : null }],
      };
    }
    return { ...catalog.query({ ...document, statements: [s] })[0], statement };
  });
}
