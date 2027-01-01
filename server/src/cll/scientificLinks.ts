import { fileURLToPath } from 'node:url';
import { loadPredicateRegistry } from '../registry/PredicateRegistry.js';
import { object } from '../revisions/RecordRevisionService.js';
import { AuthorError } from './author.js';
import type { AppContext } from '../server.js';

export const predicates = loadPredicateRegistry(
  fileURLToPath(new URL('../../../schema/registry/predicates.registry.yaml', import.meta.url)),
);
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const id = (v: unknown) => String(object(v).id ?? '');

export async function scientificLinks(ctx: AppContext, actor: string, p: Record<string, unknown>) {
  const deps = new Map<string, string>();
  const requireRef = (v: unknown, kinds: string[]) => {
    const r = object(v);
    if (r.kind !== 'record' || !kinds.includes(String(r.type)) || !id(v))
      throw new AuthorError('Expected a record reference to ' + kinds.join(' or ') + '.');
  };
  async function visit(value: unknown): Promise<void> {
    if (!value || typeof value !== 'object') return;
    const r = object(value);
    if (r.kind === 'record') {
      const key = id(r);
      if (r.revisionRef)
        throw new AuthorError('Use a current record reference. The review pins its revision.');
      if (deps.get(key) === r.type && deps.has(key)) return;
      const row = await ctx.store.get(key);
      const target = object(row?.payload);
      if (
        !row ||
        !(await ctx.authorizationService.canAccess(actor, 'read', row)) ||
        typeof r.type !== 'string' ||
        target.kind !== r.type ||
        target.status === 'retracted'
      )
        throw new AuthorError('Linked scientific record is unavailable or has a different type.');
      deps.set(key, r.type);
      return;
    }
    if (
      r.kind === 'ontology' &&
      (!id(r).startsWith(String(r.namespace) + ':') || !String(r.label ?? '').trim())
    )
      throw new AuthorError('Use a labelled ontology identifier in its declared namespace.');
    for (const child of Object.values(value)) await visit(child);
  }
  if (p.kind === 'claim') {
    if (p.subject || p.predicate || p.object || p.ontologySource) {
      const pred = predicates.getById(id(p.predicate));
      if (
        !p.subject ||
        !p.object ||
        !pred ||
        object(p.predicate).kind !== 'ontology' ||
        object(p.predicate).label !== pred.label ||
        !['ontology', 'record'].includes(String(object(p.subject).kind))
      )
        throw new AuthorError('Use a complete triple with a registered predicate ID and label.');
      if (
        p.ontologySource &&
        (object(p.subject).kind !== 'ontology' ||
          object(p.object).kind !== 'ontology' ||
          String(object(p.ontologySource).accessed) > new Date().toISOString().slice(0, 10))
      )
        throw new AuthorError('Cite a dated ontology statement with ontology subject and object.');
    } else if (p.paperStatement !== true)
      throw new AuthorError('Supply subject, predicate and object or a reviewed paper statement.');
  }
  if (p.kind === 'assertion') {
    const refs = array(p.context_refs);
    for (const r of refs) requireRef(r, ['context']);
    for (const r of array(p.evidence_refs)) requireRef(r, ['evidence']);
    const n = new Set(refs.map(id)).size;
    if (
      n !== refs.length ||
      (p.scope === 'global' ? n !== 0 : p.scope === 'single_context' ? n !== 1 : n < 2)
    )
      throw new AuthorError('Use distinct contexts matching the assertion scope.');
  }
  if (p.kind === 'material-derivation') {
    const inputs = array(p.inputs),
      outputs = array(p.outputs);
    if (!inputs.length || !outputs.length) throw new AuthorError('Name the source and resulting records.');
    for (const r of inputs)
      requireRef(r, ['material-instance', 'material', 'material-spec', 'vendor-product']);
    for (const r of outputs) requireRef(r, ['material-instance']);
    if (new Set([...inputs, ...outputs].map(id)).size !== inputs.length + outputs.length)
      throw new AuthorError('Use distinct input and output records.');
  }
  await visit(p);
  if (p.kind === 'material-spec' || p.kind === 'material-instance') {
    for (const ref of [p.vendor_product_ref, p.material_spec_ref]) {
      if (!ref) continue;
      const linked = object((await ctx.store.get(id(ref)))?.payload);
      if (
        id(linked.material_ref) !== id(p.material_ref) ||
        (linked.vendor_product_ref &&
          p.vendor_product_ref &&
          id(linked.vendor_product_ref) !== id(p.vendor_product_ref))
      )
        throw new AuthorError('The selected product or specification does not match this material.');
    }
  }
  return [...deps].map(([id, kind]) => ({ id, kind, write: false }));
}
