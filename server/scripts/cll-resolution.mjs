import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { loadCatalogSources } from './cll-catalog.mjs';
import { resolveCll, ResolutionError } from '../src/cll/resolve.ts';
import { parseCll } from '../src/cll/index.ts';

const digest = (text) => createHash('sha256').update(text).digest('hex');
const map = (obj) => new Map(Object.entries(obj));
const declaration = parse(
  readFileSync(new URL('../../schema/language/resolution.yaml', import.meta.url), 'utf8'),
);
// The manifest can name already accessible records. It never supplies permissions.
export function resolutionContext(
  { fixture = false, ref = [], bindings } = {},
  sources = loadCatalogSources(),
) {
  const operations = new Map();
  for (const name of sources.manifest.operations.verbs) {
    const verbs = sources.vocabulary.verbs.filter((v) => v.name === name);
    if (verbs.length !== 1) throw new Error('Ambiguous operation publication');
    const verb = verbs[0];
    const extension = Object.hasOwn(declaration.operations, name) ? declaration.operations[name] : {};
    const args = new Map(
      verb.args.map((a) => [
        a.name,
        extension.types?.[a.name] ??
          (a.kind === 'resolvable' ? (typeof a.domain === 'string' ? a.domain : 'reference') : a.kind),
      ]),
    );
    const preview = Object.hasOwn(declaration.previews, name) ? declaration.previews[name] : null;
    if (
      preview &&
      (Object.keys(preview.fields).some((key) => !args.has(key)) ||
        preview.required.some((key) => !Object.hasOwn(preview.fields, key)))
    )
      throw new Error('Preview contract does not match the vocabulary.');
    operations.set(name, {
      preview,
      args,
      required: verb.args.filter((a) => a.required).map((a) => a.name),
      constraints: map(extension.constraints ?? {}),
    });
  }
  const functions = new Map(
    Object.entries(declaration.functions).map(([name, f]) => [name, { args: map(f.args), result: f.result }]),
  );
  const references = new Map(),
    aliases = new Map();
  if (fixture) {
    for (const [alias, type, id] of [
      ['study', 'project', 'STU-fixture'],
      ['assay_plate', 'labware', 'PLATE-fixture'],
      ['review', 'milestone', 'TIME-fixture'],
    ]) {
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
  function add(name, id) {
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
  const revision = digest(
    JSON.stringify([
      declaration,
      sources.manifest,
      sources.vocabulary,
      ...references,
      ...[...aliases].sort(),
    ]),
  );
  return {
    revision,
    operations,
    functions,
    references,
    aliases,
    symbols: map(declaration.symbols),
    elements: map(declaration.elements),
    ...(fixture ? { project: 'STU-fixture' } : {}),
  };
}
export function identifySource(source, context, version = '0.1') {
  const sourceDigest = digest(source);
  return { sourceDigest, revision: digest(JSON.stringify([version, sourceDigest, context.revision])) };
}
export function resolveSource(source, context, allowContextOnly = false) {
  const ast = parseCll(source);
  const { sourceDigest, revision } = identifySource(source, context, ast.version);
  const canonical = JSON.stringify(ast, (key, value) => {
    if (key === 'span' || key === 'comments') return undefined;
    if (value && typeof value === 'object' && !Array.isArray(value))
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return value;
  });
  const semanticDigest = digest(canonical);
  const resolution = resolveCll(ast, context, revision, allowContextOnly);
  return { ...resolution, astVersion: ast.version, sourceDigest, semanticDigest };
}

// A new source revision is append-only. Reparse both the saved source and the
// answer. Never trust a prior resolution or a serialized AST as authorization.
export function bindSource(source, context, answer, expectedRevision) {
  const prior = resolveSource(source, context);
  const edit = parseCll(answer);
  if (expectedRevision !== prior.revision)
    throw new ResolutionError('CLL_STALE', 'The draft or resolution context changed.', edit.span);
  if (edit.statements.length !== 1 || edit.statements[0].kind !== 'bind')
    throw new ResolutionError('CLL_SEMANTIC', 'Expected exactly one BIND statement.', edit.span);
  const updated = source + '\n' + answer + '\n';
  const result = resolveSource(updated, context);
  return { source: updated, result: { ...result, parent: prior.revision } };
}
