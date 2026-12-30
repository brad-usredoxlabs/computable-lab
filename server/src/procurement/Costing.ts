import { Decimal } from 'decimal.js';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { parseUnit } from '../compiler/derive/units.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';

const policy = z
  .object({
    priority: z.array(z.enum(['list', 'quote', 'contract', 'estimate'])).nonempty(),
    maxAgeDays: z.record(z.string(), z.number().positive()),
    defaultCurrency: z.string(),
    units: z.record(z.string(), z.array(z.string())),
  })
  .parse(parse(readFileSync(new URL('../../../config/agent/pricing.yaml', import.meta.url), 'utf8')));
export const policyRevision = contentHash(policy);
export const defaultCurrency = policy.defaultCurrency;
export class PricingError extends Error {}
export type Snapshot = { recordId: string; revision: string; payload: unknown };
export type Conditions = { asOf: string; currency: string; account?: string; inventory: 'none' | 'current' };
const iso = z.string().datetime({ offset: true });
const money = z.number().nonnegative().finite().max(Number.MAX_SAFE_INTEGER);
const positive = money.positive();
const packages = z.number().int().positive().safe();
const currencies = new Set(Intl.supportedValuesOf('currency'));
const observation = z.object({
  vendor: z.string().trim().min(1),
  catalog_number: z.string().min(1),
  price: money,
  currency: z.string().refine((c) => currencies.has(c)),
  captured_at: iso,
  expires_at: iso.optional(),
  price_type: z.enum(['contract', 'quote', 'list', 'estimate', 'purchase']),
  package: z.object({ quantity: positive, unit: z.string(), count: packages }),
  minimum_order_quantity: packages.default(1),
  tiers: z.array(z.object({ min_packages: packages, price: money })).default([]),
  availability: z.enum(['in_stock', 'backorder', 'discontinued', 'unknown']).default('unknown'),
  account: z.string().trim().min(1).optional(),
  quote_number: z.string().optional(),
  url: z.string().optional(),
  source_ref: z.string().optional(),
});
export function validateConditions(c: Conditions) {
  if (
    !iso.safeParse(c.asOf).success ||
    !currencies.has(c.currency) ||
    !['current', 'none'].includes(c.inventory)
  )
    throw new PricingError('Use an ISO timestamp, ISO currency and current or none inventory.');
}
function amount(value: unknown, unit: unknown) {
  if (typeof unit !== 'string' || !money.safeParse(value).success) return;
  const symbol = unit.replace(/^u([Lg])$/, 'µ$1');
  const basis = Object.keys(policy.units).find((k) => policy.units[k]!.includes(symbol));
  if (!basis) return;
  const quantity = new Decimal(value as number);
  return {
    unit: basis,
    value: basis === 'each' ? quantity : quantity.times(parseUnit(symbol).scale).div(parseUnit(basis).scale),
  };
}
export function validateOffer(raw: unknown, product: unknown) {
  const result = observation.safeParse(raw);
  if (!result.success)
    throw new PricingError('Invalid or missing offer field: ' + result.error.issues[0]?.path.join('.'));
  const o = result.data,
    p = object(product);
  if (o.vendor !== p.vendor || o.catalog_number !== p.catalog_number)
    throw new PricingError('Offer seller and catalog number must match the product.');
  if (o.expires_at && Date.parse(o.expires_at) <= Date.parse(o.captured_at))
    throw new PricingError('Expiration must follow capture.');
  if (o.price_type === 'contract' && !o.account) throw new PricingError('A contract requires an account.');
  if (o.price_type === 'purchase' && !o.source_ref?.trim())
    throw new PricingError('A purchase requires a receipt reference.');
  if (o.price_type === 'quote' && !o.quote_number?.trim() && !o.source_ref?.trim() && !o.url)
    throw new PricingError('Supply a quote number, source or URL.');
  if (new Set(o.tiers.map((t) => t.min_packages)).size !== o.tiers.length)
    throw new PricingError('Duplicate package tier.');
  const size = amount(o.package.quantity, o.package.unit);
  if (!size || (size.unit === 'each' && !size.value.isInteger()))
    throw new PricingError('Supply a supported package amount in mass, volume or whole items.');
  return { ...o, unit: size.unit, contents: size.value.times(o.package.count) };
}
function rounded(n: Decimal, currency: string) {
  const places = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits;
  return n.toDecimalPlaces(places ?? 2, Decimal.ROUND_HALF_UP).toNumber();
}
function priceAt(o: ReturnType<typeof validateOffer>, count: number) {
  const tier = o.tiers
    .filter((t) => t.min_packages <= count)
    .sort((a, b) => b.min_packages - a.min_packages)[0];
  return tier?.price ?? o.price;
}
const stamp = (r: Snapshot) => ({ recordId: r.recordId, revision: r.revision });
export function prices(
  product: Snapshot,
  offers: Snapshot[],
  c: Conditions,
  order = 1,
  need?: Decimal,
  unit?: string,
) {
  validateConditions(c);
  const now = Date.parse(c.asOf);
  const excluded: {
    recordId: string;
    revision: string;
    captured_at: string;
    price: unknown;
    currency: unknown;
    package_size: unknown;
    reason: string;
  }[] = [];
  const rows = offers
    .flatMap((record) => {
      const raw = object(record.payload);
      if (object(raw.vendorProductRef).id !== product.recordId || Date.parse(String(raw.captured_at)) > now)
        return [];
      try {
        const o = validateOffer(raw, product.payload);
        const ageDays = (now - Date.parse(o.captured_at)) / 86400000;
        const rank = policy.priority.findIndex((type) => type === o.price_type);
        const reason = (() => {
          if (o.currency !== c.currency) return 'currency mismatch';
          if (o.account && o.account !== c.account) return 'account mismatch';
          if (o.expires_at && Date.parse(o.expires_at) <= now) return 'expired';
          if (rank < 0) return 'historical observation';
          if (o.availability === 'discontinued' || o.availability === 'backorder') return o.availability;
          if (ageDays > (policy.maxAgeDays[o.price_type] ?? 0)) return 'stale';
          if (unit && unit !== o.unit) return 'incompatible units';
          return null;
        })();
        const count = need === undefined ? order : need.div(o.contents).ceil().toNumber();
        const billable = Math.max(count, o.minimum_order_quantity);
        const packagePrice = priceAt(o, billable);
        return [
          {
            ...stamp(record),
            ...o,
            contents: o.contents.toNumber(),
            rank,
            ageDays: Math.floor(ageDays),
            reason,
            minimumPackages: o.minimum_order_quantity,
            pricedPackages: billable,
            packagePrice,
            normalizedPrice: new Decimal(packagePrice).div(o.contents).toSignificantDigits(12).toNumber(),
          },
        ];
      } catch (e) {
        if (!(e instanceof PricingError)) throw e;
        excluded.push({
          ...stamp(record),
          captured_at: String(raw.captured_at),
          price: raw.price,
          currency: raw.currency,
          package_size: raw.package_size,
          reason: e.message,
        });
        return [];
      }
    })
    .sort(
      (a, b) => Date.parse(b.captured_at) - Date.parse(a.captured_at) || a.recordId.localeCompare(b.recordId),
    );
  const eligible = rows.filter((o) => !o.reason).sort((a, b) => a.rank - b.rank);
  const first = eligible[0];
  const ambiguous =
    first &&
    eligible.some(
      (o) =>
        o.rank === first.rank &&
        (o.unit !== first.unit ||
          o.contents !== first.contents ||
          (Date.parse(o.captured_at) === Date.parse(first.captured_at) &&
            o.packagePrice !== first.packagePrice)),
    );
  const history = [...rows, ...excluded].sort(
    (a, b) => Date.parse(b.captured_at) - Date.parse(a.captured_at) || a.recordId.localeCompare(b.recordId),
  );
  return {
    rows: history,
    latest: history[0] ?? null,
    selected: ambiguous ? null : (first ?? null),
    reason: ambiguous
      ? 'ambiguous package or price'
      : first
        ? null
        : (history[0]?.reason ?? 'no usable price'),
  };
}
type Requirement = { offerId?: string; lineIds: string[]; product: Snapshot; quantity: Decimal; unit: string };
export function cost(requirements: Requirement[], offers: Snapshot[], instances: Snapshot[], c: Conditions) {
  validateConditions(c);
  const lines = requirements.map(({ offerId, lineIds, product, quantity, unit }) => {
    const stock: Snapshot[] = [];
    let available = new Decimal(0);
    if (c.inventory === 'current')
      for (const row of instances) {
        const p = object(row.payload),
          v = object(p.volume);
        if (object(p.vendor_product_ref).id !== product.recordId || p.status !== 'available') continue;
        const expires = object(p.lot).expiration_date;
        if (expires && !(Date.parse(String(expires) + 'T23:59:59Z') >= Date.now())) continue;
        const a = amount(v.value, v.unit);
        if (a?.unit !== unit) continue;
        available = available.plus(a.value);
        stock.push(row);
      }
    const shortage = Decimal.max(0, quantity.minus(available));
    const candidates = offerId ? offers.filter((o) => o.recordId === offerId) : offers;
    const { selected, reason, latest } = prices(product, candidates, c, 1, shortage, unit);
    const packagesToBuy = shortage.isZero() ? 0 : (selected?.pricedPackages ?? null);
    return {
      lineIds,
      product: stamp(product),
      quantity: quantity.toNumber(),
      unit,
      available: c.inventory === 'current' ? available.toNumber() : null,
      stock: stock.map(stamp),
      shortage: shortage.toNumber(),
      packagesToBuy,
      offer: selected,
      reason,
      ...(latest && latest.recordId !== selected?.recordId
        ? {
            latestObservation: {
              recordId: latest.recordId,
              revision: latest.revision,
              reason: latest.reason,
            },
          }
        : {}),
      consumptionCost: selected
        ? rounded(quantity.times(selected.packagePrice).div(selected.contents), c.currency)
        : null,
      procurementCost:
        packagesToBuy === 0
          ? 0
          : selected
            ? rounded(new Decimal(selected.packagePrice).times(selected.pricedPackages), c.currency)
            : null,
    };
  });
  return lines;
}
export function demand(value: unknown, unit: unknown) {
  const q = amount(value, unit);
  if (!q || !q.value.isPositive() || (q.unit === 'each' && !q.value.isInteger())) return;
  return q;
}
export function total(values: (number | null)[]) {
  return values.some((v) => v === null)
    ? null
    : values.reduce<Decimal>((a, v) => a.plus(v!), new Decimal(0)).toNumber();
}
