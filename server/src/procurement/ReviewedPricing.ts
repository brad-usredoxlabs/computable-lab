import type { AppContext } from '../server.js';
import { object } from '../revisions/RecordRevisionService.js';
import { readPins } from '../cll/liveTables.js';
import { priceManifest, pricingContext, recordRef } from '../cll/pricing.js';
import { validateOffer, PricingError, type Conditions } from './Costing.js';

// Called during preparation and again before approval. The generated payload must
// still match the reviewed hash. Link all contributing records into the staged read set.
export async function reviewedPricing(ctx: AppContext, actor: string, p: Record<string, unknown>) {
  const deps = new Map<string, string>();
  if (p.kind === 'vendor-offer') {
    const product = await ctx.store.get(String(object(p.vendorProductRef).id));
    if (!product) throw new PricingError('Product unavailable.');
    validateOffer(p, product.payload);
    return [];
  }
  if (!ctx.sourceReads) throw new PricingError('Costing requires a connected workspace.');
  const view = await ctx.sourceReads.view({ userId: actor });
  const inventory = p.inventory === 'current' ? 'current' : 'none';
  if (p.kind === 'procurement-manifest') {
    const context = await pricingContext(view, false, p.lines);
    const { costing } = priceManifest(
      context,
      { recordId: String(p.recordId), revision: 'draft', payload: p },
      { asOf: new Date().toISOString(), currency: 'USD', inventory: 'none' },
      true,
    );
    for (const check of costing.qualifications) for (const r of check.sources) deps.set(r.recordId, r.kind);
    for (const line of p.lines as Record<string, unknown>[]) {
      if (line.quoteRef) deps.set(String(object(line.quoteRef).id), 'vendor-offer');
      for (const ref of [line.materialRef, line.vendorProductRef]) {
        const r = object(ref);
        if (r.kind === 'record') {
          const id = String(r.id);
          const kind = view.entries.get(id)?.kind;
          if (!view.ids.has(id) || !kind || !['vendor-product', 'material'].includes(kind) || r.type !== kind)
            throw new PricingError('Use an accessible product or material reference.');
          deps.set(id, kind);
        }
      }
    }
  } else {
    const id = String(object(p.sourceRef).id);
    if (!view.ids.has(id) || view.entries.get(id)?.kind !== 'procurement-manifest')
      throw new PricingError('Manifest unavailable.');
    const manifest = (await readPins(view, [id]))[0]!;
    const c: Conditions = {
      currency: String(p.currency),
      asOf: String(p.asOf),
      inventory,
      ...(p.account ? { account: String(p.account) } : {}),
    };
    const context = await pricingContext(view, inventory === 'current', object(manifest.payload).lines);
    const { costing, priced } = priceManifest(context, manifest, c);
    for (const check of costing.qualifications) for (const r of check.sources) deps.set(r.recordId, r.kind);
    p.costing = costing;
    p.lines = priced.flatMap((r, i) => {
      deps.set(r.product.recordId, 'vendor-product');
      for (const stock of r.stock) deps.set(stock.recordId, 'material-instance');
      if (r.latestObservation) deps.set(r.latestObservation.recordId, 'vendor-offer');
      if (!r.offer) return [];
      deps.set(r.offer.recordId, 'vendor-offer');
      return [
        {
          lineId: 'item-' + (i + 1),
          vendorOfferRef: recordRef('vendor-offer', r.offer.recordId),
          quantity: { value: r.packagesToBuy, unit: 'package' },
          unitPrice: r.offer.packagePrice,
          totalPrice: r.procurementCost,
          approved: false,
        },
      ];
    });
  }
  return [...deps].map(([id, kind]) => ({ id, kind, write: false }));
}
