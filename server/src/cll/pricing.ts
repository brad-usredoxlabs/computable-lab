import { qualify } from '../procurement/Qualification.js';
import type { ReadView } from '../security/SourceReadService.js';
import { object } from '../revisions/RecordRevisionService.js';
import {
  cost,
  demand,
  prices,
  policyRevision,
  total,
  defaultCurrency,
  validateConditions,
  PricingError,
  type Snapshot,
  type Conditions,
} from '../procurement/Costing.js';
import type { PricingQuery } from './ast.js';
import { conceptIndex } from './concepts.js';
import { ProjectionError, readPins } from './liveTables.js';

const idOf = (r: unknown) => String(object(r).id ?? '');
export const recordRef = (type: string, id: string) => ({ kind: 'record', type, id });

export async function pricingContext(view: ReadView, stock: boolean, lines?: unknown) {
  const needs = (field: string) => Array.isArray(lines) && lines.some((l) => object(l)[field]);
  const kinds = [
    ...(needs('requiredClaimRefs') ? ['claim', 'evidence'] : []),
    ...(needs('materialSpecRef') ? ['material-spec'] : []),
    'material',
    'vendor-product',
    'vendor-offer',
    ...(stock ? ['material-instance'] : []),
  ];
  const records = await readPins(
    view,
    [...view.ids].filter((id) => kinds.includes(view.entries.get(id)?.kind ?? '')).sort(),
  );
  const byKind = (kind: string) => records.filter((r) => view.entries.get(r.recordId)?.kind === kind);
  const products = new Map(byKind('vendor-product').map((r) => [r.recordId, r]));
  const offers = byKind('vendor-offer'),
    instances = byKind('material-instance');
  const { groups, owners } = conceptIndex(view, records);
  return { visible: view.ids, records, products, offers, instances, groups, owners };
}
type Context = Awaited<ReturnType<typeof pricingContext>>;

export function priceManifest(ctx: Context, manifest: Snapshot, c: Conditions, strict = false) {
  const lines = object(manifest.payload).lines;
  if (!Array.isArray(lines) || !lines.length) throw new PricingError('Manifest has no requirements.');
  const requirements = new Map<string, Parameters<typeof cost>[0][number]>();
  const gaps: { lineIds: string[]; reason: string; consumptionCost: null; procurementCost: null }[] = [];
  const qualifications: ReturnType<typeof qualify> = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const l = object(line),
      lineId = String(l.lineId ?? ''),
      m = object(l.materialRef);
    if (!lineId || seen.has(lineId)) throw new PricingError('Requirement IDs must be unique.');
    seen.add(lineId);
    const concept = m.kind === 'ontology' ? ctx.groups.get(idOf(m)) : ctx.owners.get(idOf(m));
    const explicit = idOf(l.vendorProductRef);
    const direct = m.kind === 'record' ? ctx.products.get(idOf(m)) : undefined;
    const ref = object(l.quoteRef);
    const quote =
      ref.kind === 'record' && ref.type === 'vendor-offer'
        ? ctx.offers.find((o) => o.recordId === ref.id)
        : undefined;
    const quotedProduct = idOf(object(quote?.payload).vendorProductRef);
    const product = explicit ? ctx.products.get(explicit) : (direct ?? ctx.products.get(quotedProduct));
    const quantity = object(l.quantity);
    const q = demand(quantity.value, quantity.unit);
    let issue: string | undefined;
    if (!concept && !direct) issue = 'Material unavailable';
    else if (l.quoteRef != null && !quote) issue = 'Selected offer unavailable';
    else if (!q) issue = 'Unsupported or missing requirement quantity';
    else if (!product) issue = 'Select an accessible catalog product';
    else if (quote && quotedProduct !== product.recordId) issue = 'Offer does not match product';
    else if (direct ? direct !== product : ctx.owners.get(product.recordId) !== concept)
      issue = 'Product does not match material';
    if (issue || !q || !product) {
      if (
        strict &&
        !(
          concept &&
          !explicit &&
          !direct &&
          q &&
          l.quoteRef == null &&
          !l.requiredClaimRefs &&
          !l.materialSpecRef
        )
      )
        throw new PricingError(lineId + ': ' + issue);
      gaps.push({
        lineIds: [lineId],
        reason: issue ?? 'Missing input',
        consumptionCost: null,
        procurementCost: null,
      });
      continue;
    }
    if (l.materialSpecRef || l.requiredClaimRefs) {
      const checks = qualify(l, product, ctx.records, ctx.visible, strict);
      qualifications.push(...checks);
      const blocked = checks.find((c) => c.status !== 'satisfied');
      if (blocked) {
        gaps.push({
          lineIds: [lineId],
          reason: blocked.reason,
          consumptionCost: null,
          procurementCost: null,
        });
        continue;
      }
    }
    const prior = requirements.get(product.recordId);
    if (prior) {
      if (q.unit !== prior.unit) throw new PricingError('Conflicting dimensions for the same product.');
      if (quote && prior.offerId && prior.offerId !== quote.recordId)
        throw new PricingError('Conflicting offers for the same product.');
      if (quote) prior.offerId = quote.recordId;
      prior.quantity = prior.quantity.plus(q.value);
      prior.lineIds.push(lineId);
    } else
      requirements.set(product.recordId, {
        lineIds: [lineId],
        product,
        ...(quote ? { offerId: quote.recordId } : {}),
        quantity: q.value,
        unit: q.unit,
      });
  }
  const priced = cost([...requirements.values()], ctx.offers, ctx.instances, c);
  const rows = [...priced, ...gaps];
  return {
    priced,
    costing: {
      ...c,
      manifestRevision: manifest.revision,
      policyRevision,
      requirements: rows,
      qualifications,
      consumptionCost: total(rows.map((l) => l.consumptionCost)),
      procurementCost: total(rows.map((l) => l.procurementCost)),
    },
  };
}

export async function readPricing(
  view: ReadView,
  s: PricingQuery,
  limit: number,
  pin: (sources: { recordId: string; revision: string }[]) => Promise<void>,
) {
  try {
    const c: Conditions = {
      asOf: s.asOf ?? new Date().toISOString(),
      currency: s.currency ?? defaultCurrency,
      inventory: s.topic === 'COSTS' ? (s.inventory ?? (s.asOf ? 'none' : 'current')) : 'none',
      ...(s.account ? { account: s.account } : {}),
    };
    validateConditions(c);
    const snapshot = view.commit ? { snapshot: view.commit } : {};
    const kind = view.ids.has(s.id) ? view.entries.get(s.id)?.kind : undefined;
    const finish = async (rows: unknown[], sources: Snapshot[], hint: unknown) => {
      if (sources.length) await pin(sources.map(({ recordId, revision }) => ({ recordId, revision })));
      return { ...snapshot, rows: rows.slice(0, limit), partial: rows.length > limit, hint };
    };
    if (kind === 'budget' && s.topic === 'COSTS') {
      if (s.asOf || s.inventory || s.quantity || s.currency || s.account)
        throw new PricingError('Use the source manifest for repricing.');
      const budget = (await readPins(view, [s.id]))[0]!;
      const saved = object(budget.payload).costing;
      if (!saved) throw new PricingError('No saved cost snapshot. Use the source manifest.');
      return finish(
        [saved],
        [budget],
        'Stored estimate at the reviewed revision. Reprice the source manifest for a new estimate.',
      );
    }
    const source =
      kind === 'procurement-manifest' && s.topic === 'COSTS' ? (await readPins(view, [s.id]))[0] : undefined;
    const context = await pricingContext(view, c.inventory === 'current', object(source?.payload).lines);
    const { products, offers, owners, groups, records } = context;
    const product = products.get(s.id);
    if (s.topic !== 'COSTS') {
      const group = groups.get(s.id) ?? owners.get(s.id);
      const targets =
        s.topic === 'PRICES'
          ? group
            ? [...products.values()].filter((p) => owners.get(p.recordId) === group)
            : []
          : product
            ? [product]
            : [];
      if (s.topic === 'PRICES' ? !group : !product) throw new PricingError('Product or concept unavailable.');
      const pins = new Set(targets.map((p) => p.recordId));
      if (s.topic === 'PRICES') for (const m of group!.members) pins.add(m.recordId);
      const rows = targets.flatMap((p): unknown[] => {
        const { name, vendor, catalog_number } = object(p.payload);
        const summary = { productId: p.recordId, name, vendor, catalog_number };
        const { rows, latest, selected, reason } = prices(p, offers, c, s.quantity ?? 1);
        for (const row of rows) pins.add(row.recordId);
        if (s.topic === 'PRICES') return [{ ...summary, latest, selected, reason }];
        return rows.map((row) => ({ ...row, selected: row.recordId === selected?.recordId }));
      });
      return finish(
        rows,
        records.filter((r) => pins.has(r.recordId)),
        {
          ...c,
          policyRevision,
          packages: s.quantity ?? 1,
          note: 'Price per package. Check unit, account, availability and eligibility. Product suitability requires review.',
        },
      );
    }
    let manifest: Snapshot;
    if (product && s.quantity && s.unit) {
      manifest = {
        ...product,
        payload: {
          lines: [
            {
              lineId: 'requested',
              materialRef: recordRef('vendor-product', s.id),
              quantity: { value: s.quantity, unit: s.unit },
            },
          ],
        },
      };
    } else if (source && !s.quantity) {
      manifest = source;
    } else throw new PricingError('Use a manifest ID or product ID with QUANTITY and a quoted unit.');
    const { costing, priced } = priceManifest(context, manifest, c);
    const ids = new Set([
      s.id,
      ...costing.qualifications.flatMap((c) => c.sources.map((r) => r.recordId)),
      ...priced.flatMap((row) => [
        row.product.recordId,
        row.offer?.recordId,
        row.latestObservation?.recordId,
        ...row.stock.map((x) => x.recordId),
      ]),
    ]);
    return finish(
      [costing],
      [...(product ? [] : [manifest]), ...records.filter((r) => ids.has(r.recordId))],
      'Estimate only. Stock covers available, explicitly linked instances with recorded amounts. Unpriced costs are unknown. No tax, freight or exchange conversion.',
    );
  } catch (error) {
    if (error instanceof PricingError) throw new ProjectionError(error.message);
    throw error;
  }
}
