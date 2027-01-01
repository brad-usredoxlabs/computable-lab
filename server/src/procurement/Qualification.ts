import { object } from '../revisions/RecordRevisionService.js';
import { PricingError, type Snapshot } from './Costing.js';

type Check = {
  lineId: string;
  status: 'satisfied' | 'contradicted' | 'unknown';
  reason: string;
  sources: { recordId: string; revision: string; kind: string }[];
};
const refs = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const id = (v: unknown) => String(object(v).id ?? '');
export function qualify(
  line: Record<string, unknown>,
  product: Snapshot,
  records: Snapshot[],
  visible: ReadonlySet<string>,
  strict: boolean,
) {
  const checks: Check[] = [];
  const byId = new Map(records.map((r) => [r.recordId, r]));
  function resolve(ref: unknown, kind: string) {
    const r = byId.get(id(ref));
    if (
      r &&
      object(ref).kind === 'record' &&
      object(ref).type === kind &&
      !object(ref).revisionRef &&
      object(r.payload).kind === kind
    )
      return r;
    if (strict) throw new PricingError('Use an accessible current ' + kind + ' record.');
    return undefined;
  }
  function check(status: Check['status'], reason: string, rows: Snapshot[]) {
    checks.push({
      lineId: String(line.lineId),
      status,
      reason,
      sources: rows.map((r) => ({
        recordId: r.recordId,
        revision: r.revision,
        kind: String(object(r.payload).kind),
      })),
    });
  }
  if (line.materialSpecRef) {
    const spec = resolve(line.materialSpecRef, 'material-spec');
    const p = object(spec?.payload);
    const linked = id(p.vendor_product_ref);
    if (
      !spec ||
      !linked ||
      object(p.vendor_product_ref).kind !== 'record' ||
      (p.state ?? p.status) !== 'active' ||
      (p.status && p.status !== 'active')
    )
      check('unknown', 'An active specification linked to this product is required.', spec ? [spec] : []);
    else if (linked !== product.recordId || id(p.material_ref) !== id(object(product.payload).material_ref))
      check('contradicted', 'The specification names another product or material.', [spec]);
    else check('satisfied', 'The active specification identifies this product.', [spec]);
  }
  for (const ref of refs(line.requiredClaimRefs)) {
    const claim = resolve(ref, 'claim');
    const p = object(claim?.payload);
    if (
      !claim ||
      p.status === 'retracted' ||
      object(p.subject).kind !== 'record' ||
      object(p.subject).type !== 'vendor-product' ||
      id(p.subject) !== product.recordId ||
      !p.predicate ||
      !p.object
    ) {
      check('unknown', 'A current claim about this exact product is required.', claim ? [claim] : []);
      continue;
    }
    // A contextual assertion cannot establish unrestricted product suitability.
    // Require direct evidence for the specified proposition, with readable sources.
    const relevant = records.filter((r) => {
      const e = object(r.payload);
      return (
        e.kind === 'evidence' &&
        e.status !== 'retracted' &&
        ['supports', 'refutes', 'assesses'].some((k) =>
          refs(e[k]).some((t) => object(t).type === 'claim' && id(t) === claim.recordId),
        )
      );
    });
    const stance = (r: Snapshot, k: string) =>
      refs(object(r.payload)[k]).some((t) => object(t).type === 'claim' && id(t) === claim.recordId);
    const complete = relevant.every((r) => {
      const sources = refs(object(r.payload).sources);
      return (
        sources.every((s) => visible.has(id(object(s).ref))) &&
        sources.some((s) => ['context', 'measurement_context'].includes(String(object(s).type))) &&
        sources.some((s) => object(s).type === 'result')
      );
    });
    const support = relevant.some((r) => stance(r, 'supports'));
    const refute = relevant.some((r) => stance(r, 'refutes'));
    const sources = [claim, ...relevant];
    if (!complete || support === refute || relevant.some((r) => stance(r, 'assesses')))
      check('unknown', 'Evidence is missing, inaccessible, inconclusive or conflicting.', sources);
    else if (refute) check('contradicted', 'Evidence refutes the required product claim.', sources);
    else check('satisfied', 'Evidence supports the required product claim.', sources);
  }
  return checks;
}
