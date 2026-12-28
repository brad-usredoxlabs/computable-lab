import { nativeRelativePath } from '../../component-files.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { ResolutionContext } from './resolve.js';
import type * as Resolver from './resolve.js';
import type * as Parser from './index.js';

type Sources = {
  manifest: {
    operations: { verbs: string[] };
    types?: Record<string, string>;
    provisionalConcepts?: string[];
    creation?: Record<string, CreationDeclaration>;
  };
  creations?: Map<string, Resolver.CreationContract>;
  vocabulary: {
    verbs: { name: string; args: { name: string; kind: string; domain?: unknown; required?: boolean }[] }[];
  };
};
interface CreationDeclaration {
  version: 1;
  owner: string;
  adapter: string;
  lint: string;
  fields: string[];
  generated: string[];
  returning: string[];
  duplicateKeys: string[];
  physical: boolean;
  review: 'biologist';
}
// Project installed capabilities only. A missing or drifted adapter leaves its type read-only.
export function creationContracts(
  manifest: Sources['manifest'],
  load = (path: string) => parse(readFileSync(new URL('../../../' + path, import.meta.url), 'utf8')),
) {
  const result = new Map<string, Resolver.CreationContract>();
  if (!manifest.creation) return result;
  const owners = load('config/agent/native-creation.yaml').owners;
  const adapters = load('config/drafting/adapters.yaml').adapters;
  const policy = load('config/agent/operation-consent.yaml').provisionalRecords;
  for (const [type, rule] of Object.entries(manifest.creation)) {
    const path = manifest.types?.[type];
    if (!path) continue;
    try {
      if (!/^[a-z][a-z0-9-]*$/.test(rule.owner)) continue;
      const component = load(nativeRelativePath(rule.owner));
      const schema = load('schema/' + path);
      const lint = load('schema/' + rule.lint);
      const owner = owners[rule.owner];
      const native = owner?.kinds?.[type];
      const adapter = adapters[rule.adapter];
      const fields = schema.properties;
      const required: string[] = schema.required.filter((key: string) => !rule.generated.includes(key));
      if (
        component.id !== rule.owner ||
        component.implemented !== true ||
        component.nativeReviewAdapter !== rule.adapter ||
        !component.discovery.directCreationKinds.includes(type) ||
        !Object.values(component.outputs).some((output) => {
          const declared = output as { recordKind: string; schema: string };
          return declared.recordKind === type && declared.schema === schema.$id;
        }) ||
        !native ||
        !native.prefix ||
        !owner.directJourney ||
        native.schema !== schema.$id ||
        native.physical !== rule.physical ||
        fields.kind?.const !== type ||
        fields.id?.type !== 'string' ||
        lint.schemaId !== schema.$id ||
        lint.lintVersion !== 1 ||
        adapter?.humanReviewedCreate !== true ||
        !adapter.operations.includes('create-local-record') ||
        !rule.fields.length ||
        rule.fields.some((key) => rule.generated.includes(key) || fields[key]?.type !== 'string') ||
        required.some((key) => !rule.fields.includes(key)) ||
        rule.duplicateKeys.some((key) => !rule.fields.includes(key)) ||
        rule.returning.some((key) => ![...rule.fields, ...rule.generated].includes(key))
      )
        continue;
      const provisional =
        !rule.physical &&
        !!manifest.provisionalConcepts?.includes(type) &&
        policy?.[type]?.promotionAdapter === rule.owner &&
        policy[type].scope === 'design' &&
        rule.fields.every((key) => policy[type].fields.includes(key));
      const edits = adapters['cll-record-change'];
      const kind = edits?.kinds?.[type];
      const changeRule =
        edits?.allowUpdates === true &&
        edits.captureRevisionsOnUpdate === true &&
        edits.humanReviewedCreate === true &&
        ['UPDATE', 'RETIRE'].every((op) => edits.operations?.includes(op)) &&
        typeof kind?.lifecycle === 'string' &&
        typeof kind.retireTo === 'string'
          ? { lifecycle: kind.lifecycle, retireTo: kind.retireTo }
          : undefined;
      result.set(type, {
        ...rule,
        ...(changeRule ? { changeRule } : {}),
        provisional,
        required,
        schemaId: schema.$id,
        journey: owner.directJourney,
        constraints: Object.fromEntries(
          rule.fields.map((key) => [
            key,
            { choices: fields[key].enum ?? null, minLength: fields[key].minLength ?? 0 },
          ]),
        ),
        contractRevision: digest(JSON.stringify([rule, schema, lint, policy?.[type]])),
        adapterRevision: digest(JSON.stringify([owner, adapter, component, edits])),
      });
    } catch {
      continue;
    }
  }
  return result;
}

type Names = Record<string, string>;
type Rules = {
  dependencies: ResolutionContext['dependencies'];
  parameterDefaults: { value: unknown; reference: unknown; fields: Record<string, unknown> };
  operations: Record<
    string,
    { layout?: 'series'; types?: Names; constraints?: Names; parameters?: Record<string, unknown> }
  >;
  functions: Record<string, { args: Names; result: string }>;
  previews: Record<string, Resolver.PreviewContract>;
  symbols: Names;
  elements: Names;
};
// Validate installed metadata before either CLI or server can use it.
export function parameterSemantics(raw: unknown, fields: ReadonlyMap<string, string>) {
  const result = new Map<string, Resolver.ParameterSemantics>();
  if (raw === undefined) return result;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid CLL parameters');
  for (const [field, value] of Object.entries(raw)) {
    const invalid = () => Error('Invalid CLL parameter semantics for ' + field);
    if (!fields.has(field) || !value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
    if (
      Object.keys(value).some(
        (k) => !['responsibility', 'unit', 'dependsOn', 'suggestions', 'calculation'].includes(k),
      )
    )
      throw invalid();
    const { responsibility, unit, dependsOn, suggestions } = value;
    if (
      suggestions !== undefined &&
      (responsibility !== 'resource-requirement' ||
        fields.get(field) !== 'text' ||
        !Array.isArray(suggestions) ||
        suggestions.some((s) => typeof s !== 'string' || !s.trim()))
    )
      throw invalid();
    if (unit !== undefined && (unit !== 'uL' || fields.get(field) !== 'quantity')) throw invalid();
    if (responsibility !== 'derived' && value.calculation !== undefined) throw invalid();
    switch (responsibility) {
      case 'derived':
      case 'provision-or-select':
        if (
          !Array.isArray(dependsOn) ||
          !dependsOn.length ||
          new Set(dependsOn).size !== dependsOn.length ||
          dependsOn.some((key) => typeof key !== 'string' || !Object.hasOwn(raw, key))
        )
          throw invalid();
        break;
      case 'scientist-decision':
      case 'resource-requirement':
      case 'deferred-decision':
        if (dependsOn !== undefined) throw invalid();
        break;
      default:
        throw invalid();
    }
    result.set(field, value);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(field: string) {
    if (visited.has(field)) return;
    if (visiting.has(field)) throw Error('Cyclic CLL parameter dependency at ' + field);
    visiting.add(field);
    const rule = result.get(field)!;
    if ('dependsOn' in rule) rule.dependsOn.forEach(visit);
    if (
      rule.responsibility === 'derived' &&
      (rule.calculation !== 'retained-volume-transfer' ||
        rule.unit !== 'uL' ||
        rule.dependsOn.length !== 2 ||
        result.get(rule.dependsOn[0]!)?.unit !== rule.unit ||
        result.get(rule.dependsOn[0]!)?.responsibility !== 'scientist-decision' ||
        fields.get(rule.dependsOn[1]!) !== 'factor')
    )
      throw Error('Invalid CLL parameter calculation for ' + field);
    if (
      rule.responsibility === 'provision-or-select' &&
      (fields.get(field) !== 'labware' ||
        rule.dependsOn.length !== 1 ||
        result.get(rule.dependsOn[0]!)?.responsibility !== 'resource-requirement' ||
        fields.get(rule.dependsOn[0]!) !== 'text')
    )
      throw Error('Invalid CLL parameter resource for ' + field);
    visiting.delete(field);
    visited.add(field);
  }
  for (const field of result.keys()) visit(field);
  return result;
}

type Options = { fixture?: boolean; ref?: string[]; bindings?: string };

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const map = (obj: Names) => new Map(Object.entries(obj));
const declaration: Rules = parse(
  readFileSync(new URL('../../../schema/language/resolution.yaml', import.meta.url), 'utf8'),
);
// The compiler, API and offline catalog share the same checked operation contracts.
export function operationContracts(sources: Sources) {
  const operations: ResolutionContext['operations'] = new Map();
  for (const name of sources.manifest.operations.verbs) {
    const verbs = sources.vocabulary.verbs.filter((v) => v.name === name);
    if (verbs.length !== 1) throw new Error('Ambiguous operation publication');
    const verb = verbs[0]!;
    const extension = Object.hasOwn(declaration.operations, name) ? declaration.operations[name]! : {};
    const args = new Map(
      verb.args.map((a) => [
        a.name,
        extension.types?.[a.name] ??
          (a.kind === 'resolvable' ? (typeof a.domain === 'string' ? a.domain : 'reference') : a.kind),
      ]),
    );
    const preview = Object.hasOwn(declaration.previews, name) ? declaration.previews[name]! : null;
    if (
      preview &&
      (Object.keys(preview.fields).some((key) =>
        preview.fields[key] === 'horizontal'
          ? key !== 'direction' ||
            extension.constraints?.[key] !== 'direction' ||
            preview.verifier !== 'serial-pattern'
          : !args.has(key),
      ) ||
        preview.required.some((key) => !Object.hasOwn(preview.fields, key)))
    )
      throw new Error('Preview contract does not match the vocabulary.');
    const constraints = map(extension.constraints ?? {});
    const fields = new Map([...args, ...constraints]);
    const defaults = declaration.parameterDefaults;
    const rules = Object.fromEntries(
      verb.args.map((a) => [
        a.name,
        defaults.fields[a.name] ?? (a.kind === 'resolvable' ? defaults.reference : defaults.value),
      ]),
    );
    for (const key of constraints.keys()) {
      if (args.has(key)) throw Error('Duplicate operation field ' + key);
      rules[key] = defaults.value;
    }
    const parameters = parameterSemantics({ ...rules, ...extension.parameters }, fields);
    const formats = [...parameters.values()].flatMap((p) =>
      p.responsibility === 'provision-or-select' ? p.dependsOn : [],
    );
    if (
      formats.length > 1 ||
      (extension.layout !== undefined &&
        (extension.layout !== 'series' ||
          !formats.length ||
          fields.get('points') !== 'positive_integer' ||
          fields.get('direction') !== 'direction'))
    )
      throw Error('Unsupported CLL layout contract for ' + name);
    // Classification alone does not open omitted optional arguments for BIND.
    const designInputs = new Set(
      [...parameters.values()].flatMap((p) => ('dependsOn' in p ? p.dependsOn : [])),
    );
    operations.set(name, {
      parameters,
      designInputs,
      ...(formats[0] ? { layout: extension.layout ?? 'plate', layoutFormat: formats[0] } : {}),
      preview,
      args,
      required: verb.args.filter((a) => a.required).map((a) => a.name),
      constraints,
    });
  }
  return operations;
}
// Node strip-types loads the CLI dependencies as .ts and the service uses emitted .js.
export function sourceTools(
  { parseCll }: Pick<typeof Parser, 'parseCll'>,
  { resolveCll, ResolutionError }: Pick<typeof Resolver, 'resolveCll' | 'ResolutionError'>,
) {
  // The manifest can name already accessible records. It never supplies permissions.
  function resolutionContext(
    { fixture = false, ref = [], bindings }: Options,
    sources: Sources,
  ): ResolutionContext {
    const operations = operationContracts(sources);
    const functions = new Map(
      Object.entries(declaration.functions).map(([name, f]) => [
        name,
        { args: map(f.args), result: f.result },
      ]),
    );
    const references: ResolutionContext['references'] = new Map(),
      aliases = new Map<string, string>();
    if (fixture) {
      for (const [alias, type, id] of [
        ['study', 'project', 'STU-fixture'],
        ['assay_plate', 'labware', 'PLATE-fixture'],
        ['review', 'milestone', 'TIME-fixture'],
      ] as const) {
        references.set(id, { type, id, revision: 'fixture-v1' });
        aliases.set(alias, id);
      }
    }
    const reject = () => {
      throw new ResolutionError('CLL_UNAVAILABLE', 'Invalid or unavailable reference mapping.', {
        start: 0,
        end: 0,
      });
    };
    function add(name: string, id: unknown) {
      if (typeof id !== 'string') return reject();
      if (
        !/^[A-Za-z_][A-Za-z_0-9]*$/.test(name) ||
        !references.has(id) ||
        (aliases.has(name) && aliases.get(name) !== id)
      )
        reject();
      aliases.set(name, id);
    }
    if (bindings) {
      const manifest = parse(readFileSync(bindings, 'utf8'));
      if (
        manifest?.version !== 1 ||
        !manifest.references ||
        typeof manifest.references !== 'object' ||
        Array.isArray(manifest.references) ||
        Object.keys(manifest).some((k) => !['version', 'references'].includes(k))
      )
        reject();
      for (const [name, id] of Object.entries(manifest.references)) add(name, id);
    }
    for (const mapping of ref) {
      const split = mapping.indexOf('=');
      if (split < 1) reject();
      add(mapping.slice(0, split), mapping.slice(split + 1));
    }
    const creations = sources.creations ?? creationContracts(sources.manifest);
    const revision = digest(
      JSON.stringify([
        declaration,
        ...creations,
        sources.manifest,
        sources.vocabulary,
        ...references,
        ...[...aliases].sort(),
      ]),
    );
    return {
      revision,
      operations,
      dependencies: declaration.dependencies,
      creations,
      functions,
      references,
      aliases,
      symbols: map(declaration.symbols),
      elements: map(declaration.elements),
      ...(fixture ? { project: 'STU-fixture' } : {}),
    };
  }
  function identifySource(source: string, context: ResolutionContext, version = '0.1') {
    const sourceDigest = digest(source);
    return { sourceDigest, revision: digest(JSON.stringify([version, sourceDigest, context.revision])) };
  }
  function resolveSource(source: string, context: ResolutionContext, allowContextOnly = false) {
    const ast = parseCll(source);
    const { sourceDigest, revision } = identifySource(source, context, ast.version);
    const canonical = JSON.stringify(ast, (key, value) => {
      if (key === 'span' || key === 'comments') return undefined;
      if (value && typeof value === 'object' && !Array.isArray(value))
        return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
      return value;
    });
    const semanticDigest = digest(canonical);
    const resolution = resolveCll(ast, context, revision, allowContextOnly, { sourceDigest, semanticDigest });
    return { ...resolution, astVersion: ast.version, sourceDigest, semanticDigest };
  }

  // A new source revision is append-only. Reparse both the saved source and the
  // answer. Never trust a prior resolution or a serialized AST as authorization.
  function bindSource(source: string, context: ResolutionContext, answer: string, expectedRevision: string) {
    const prior = resolveSource(source, context);
    const edit = parseCll(answer);
    if (expectedRevision !== prior.revision)
      throw new ResolutionError('CLL_STALE', 'The draft or resolution context changed.', edit.span);
    if (edit.statements.length !== 1 || edit.statements[0]?.kind !== 'bind')
      throw new ResolutionError('CLL_SEMANTIC', 'Expected exactly one BIND statement.', edit.span);
    const updated = source + '\n' + answer + '\n';
    const result = resolveSource(updated, context);
    return { source: updated, result: { ...result, parent: prior.revision } };
  }

  return { resolutionContext, identifySource, resolveSource, bindSource };
}
