// Projection over trusted installed declarations. No record store or dispatch hooks.
import type { Document, Span } from './ast.js';
import type { ComposableCatalog } from '../graph-query/composableTypes.js';
import type { ScientistIntentVerbEntry } from '../compiler/scientistIntent/vocabulary.js';

interface Field {
  type?: string | string[];
  $ref?: string;
  minItems?: number;
  maxItems?: number;
  properties?: Record<string, Field>;
  enum?: unknown[];
  const?: unknown;
}
interface Schema {
  $id: string;
  properties: Record<string, Field>;
  required?: string[];
  allOf?: { if?: Field; then?: Field }[];
}
export interface CatalogSources {
  components?: ReturnType<typeof import('../compiler/bundles.js').componentInventory>;
  bundles?: import('../compiler/bundles.js').BundleContract[];
  manifest: {
    version: 1;
    provisionalConcepts?: string[];
    types: Record<string, string>;
    operations: { verbs: string[]; registry: string[] };
    relations: string[];
    comparisons: Record<string, string[]>;
  };
  contracts?: import('./resolve.js').ResolutionContext['operations'];
  creations?: Map<string, import('./resolve.js').CreationContract>;
  schemas: Record<string, Schema>;
  graph: ComposableCatalog;
  vocabulary: { version: number; verbs: ScientistIntentVerbEntry[] };
  registry: { version: string; operations: { id: string; primitive?: string }[] };
  intentSchemaId: string;
}
export type MetadataAccess = (kind: 'component' | 'type' | 'operation' | 'field' | 'relationship', name: string) => boolean;

export class CatalogError extends Error {
  code: string;
  span: Span;
  constructor(code: string, message: string, span: Span) {
    super(message);
    this.code = code;
    this.span = span;
  }
}

function unique<T>(items: readonly T[], matches: (item: T) => boolean): T {
  const found = items.filter(matches);
  if (found.length !== 1) throw new Error('Missing or ambiguous published catalog mapping');
  return found[0]!;
}

function cardinality(field: Field, required: boolean) {
  const min = required ? 1 : 0;
  return field.type === 'array'
    ? { min: required ? (field.minItems ?? 0) : 0, max: field.maxItems ?? null }
    : { min, max: 1 };
}

function projectType(
  sources: CatalogSources,
  name: string,
  schema: Schema,
  visible: Map<string, string>,
  allows: MetadataAccess,
) {
  const { graph, manifest } = sources;
  const node = graph.nodes.find((n) => visible.get(n.id) === name);
  const relations = [];
  if (node) {
    for (const id of manifest.relations) {
      if (!allows('relationship', id)) continue;
      const r = unique(graph.relations, (r) => r.id === id);
      const from = r.from.flatMap((n) => visible.get(n) ?? []);
      const to = r.to.flatMap((n) => visible.get(n) ?? []);
      if (from.length && to.length && (from.includes(name) || to.includes(name))) {
        relations.push({
          id,
          from,
          to,
          availability: r.availability,
          resolver: 'graph-query-v2',
          cardinality: null,
          // Free-form evidence can mention endpoints outside this projection.
          ...(from.length === r.from.length && to.length === r.to.length
            ? { meaning: r.meaning, evidenceRule: r.evidenceRule }
            : {}),
        });
      }
    }
  }
  const properties = [];
  for (const [key, field] of Object.entries(schema.properties)) {
    if (!allows('field', name + '.' + key)) continue;
    const required = schema.required?.includes(key) ?? false;
    const pointer = schema.$id + '#/properties/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
    const binding = node?.fields.find((f) => f.schemaRef === pointer);
    const comparisons = binding
      ? (manifest.comparisons[binding.type] ?? []).filter((op) => graph.operators.comparison.includes(op))
      : [];
    properties.push({
      name: key,
      schemaRef: pointer,
      type: field.type ?? 'schema-defined',
      required,
      cardinality: cardinality(field, required),
      units: field.properties?.unit?.enum ?? (binding?.unit ? [binding.unit] : null),
      comparisons,
      projection: binding ? { id: binding.id, type: binding.type, availability: binding.availability } : null,
    });
  }
  const unitsByDimension =
    properties.some((p) => p.name === 'unit') && properties.some((p) => p.name === 'dimension')
      ? (schema.allOf ?? []).flatMap((rule) => {
          const dimension = rule.if?.properties?.dimension?.const;
          const units = rule.then?.properties?.unit?.enum;
          return typeof dimension === 'string' && units ? [{ dimension, units }] : [];
        })
      : [];
  const creation = sources.creations?.get(name);
  const admitted =
    creation &&
    creation.schemaId === schema.$id &&
    [...creation.fields, ...creation.returning].every((key) => allows('field', name + '.' + key));
  const provisional =
    admitted &&
    creation.provisional &&
    manifest.provisionalConcepts?.includes(name) &&
    schema.properties.kind?.const === name &&
    schema.properties.name &&
    schema.properties.domain
      ? { provisional: { scope: 'design', requiresHostGrant: true } }
      : {};
  return {
    ...(admitted ? { creation: { ...creation, access: 'not-evaluated' } } : {}),
    ...provisional,
    properties,
    unitsByDimension,
    relations,
    graphMapping: node?.id ?? null,
  };
}

type Entry = {
  name: string;
  id: string;
  source: string;
  version: string | number;
  schemaRef: string | null;
  access: 'metadata-only';
  details: Record<string, unknown>;
};

// Build a separate immutable projection per authorization scope. A hidden entry
// never participates in ambiguity detection, list counts or relationship endpoints.
export function createCatalog(sources: CatalogSources, allows: MetadataAccess) {
  const { manifest, schemas, graph, vocabulary, registry } = sources;
  const types = new Map<string, Entry>(),
    operations = new Map<string, Entry>();
  function add(map: Map<string, Entry>, entry: Entry) {
    if (map.has(entry.name)) throw new Error('Ambiguous published catalog name');
    map.set(entry.name, structuredClone(entry));
  }
  function visibleDomain(domain: string | readonly string[] | undefined) {
    if (!domain) return null;
    if (typeof domain === 'string') return allows('type', domain) ? domain : null;
    const allowed = domain.filter((d) => allows('type', d));
    return allowed.length ? allowed : null;
  }
  const visible = new Map<string, string>();
  const published = Object.keys(manifest.types).filter((name) => allows('type', name));
  if (graph.admission.advertise) {
    for (const name of published) {
      const id = schemas[name]!.$id;
      const matches = graph.nodes.filter((n) => n.schemaId === id && !n.projectionPath);
      if (matches.length > 1 || matches.some((n) => visible.has(n.id)))
        throw new Error('Ambiguous graph type binding');
      if (matches.length) visible.set(matches[0]!.id, name);
    }
  }
  for (const name of published) {
    const schema = schemas[name]!;
    add(types, {
      name,
      id: schema.$id,
      source: 'schema',
      version: manifest.version,
      schemaRef: schema.$id,
      access: 'metadata-only',
      details: projectType(sources, name, schema, visible, allows),
    });
  }
  for (const name of manifest.operations.verbs) {
    if (!allows('operation', name)) continue;
    const verb = unique(vocabulary.verbs, (v) => v.name === name);
    add(operations, {
      name,
      id: name,
      source: 'scientist-intent',
      version: vocabulary.version,
      schemaRef: sources.intentSchemaId,
      access: 'metadata-only',
      details: {
        class: verb.class,
        layoutProjection: sources.contracts?.get(name)?.layout ?? null,
        parameters: Object.fromEntries(sources.contracts?.get(name)?.parameters ?? []),
        constraints: Object.fromEntries(sources.contracts?.get(name)?.constraints ?? []),
        arguments: verb.args.map((arg) => ({
          name: arg.name,
          kind: arg.kind,
          required: arg.required,
          domain: visibleDomain(arg.domain),
          cardinality: arg.cardinality ?? 'one',
        })),
        implementation: null,
      },
    });
  }
  for (const id of manifest.operations.registry) {
    const name = 'registry_' + id;
    if (!allows('operation', name)) continue;
    const op = unique(registry.operations, (o) => o.id === id);
    add(operations, {
      name,
      id,
      source: 'operation-registry',
      version: registry.version,
      schemaRef: null,
      access: 'metadata-only',
      details: { primitive: op.primitive ?? null, arguments: null, implementation: null },
    });
  }

  for (const contract of sources.bundles ?? []) {
    if (!allows('operation', contract.operation)) continue;
    add(operations, {
      name: contract.operation, id: contract.operation, source: 'component-bundle',
      version: contract.version, schemaRef: null, access: 'metadata-only', details: contract,
    });
  }

  function query(document: Document) {
    if (document.version !== '0.1')
      throw new CatalogError('CLL_UNSUPPORTED', 'Unsupported CLL AST version.', document.span);
    // Validate the entire batch before resolving any requested names.
    const requests = document.statements.map((s, index) => {
      if (s.kind === 'inspect') {
        if (s.command === 'SHOW' && s.topic === 'COMPONENTS')
          return { map: null, index, name: null, span: s.span };
        if (s.command === 'SHOW' && (s.topic === 'TYPES' || s.topic === 'OPERATIONS'))
          return { map: s.topic === 'TYPES' ? types : operations, index, name: null, span: s.span };
        if (
          s.command === 'DESCRIBE' &&
          (s.topic === 'TYPE' || s.topic === 'OPERATION') &&
          typeof s.target === 'string'
        )
          return { map: s.topic === 'TYPE' ? types : operations, index, name: s.target, span: s.span };
      }
      throw new CatalogError(
        'CLL_UNSUPPORTED',
        'Only catalog SHOW and DESCRIBE statements are supported.',
        s.span,
      );
    });
    return requests.map(({ map, index, name, span }) => {
      if (!map) return { statement: index, kind: 'component',
        entries: (sources.components ?? []).filter(c => allows('component', c.id)) };
      const kind = map === types ? 'type' : 'operation';
      if (name === null) {
        const entries = [...map.values()]
          .map(({ details, ...summary }) => summary)
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        return { statement: index, kind, entries };
      }
      const entry = map.get(name);
      if (!entry) throw new CatalogError('CLL_UNAVAILABLE', 'No accessible catalog entry.', span);
      return { statement: index, kind, entries: [structuredClone(entry)] };
    });
  }
  return { query };
}
