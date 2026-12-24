import type { AppContext } from '../server.js';
import type { CllDesign } from '../cll/chat.js';
import type { PlateBinding } from '../cll/resolve.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';
import { token, contentHash, object } from '../revisions/RecordRevisionService.js';

// Read physical identity and geometry separately. A definition by itself is never stock.
async function candidate(
  ctx: AppContext,
  actor: string,
  study: string,
  instance: RecordEnvelope,
  grid: { rows: number; columns: number },
): Promise<PlateBinding | undefined> {
  const p = object(instance.payload);
  const revision = token(instance);
  const linked = object(p.links).studyId;
  if (
    !revision ||
    p.kind !== 'labware-instance' ||
    p.recordId !== instance.recordId ||
    p.state !== 'available' ||
    (linked !== undefined && linked !== study) ||
    typeof p.labwareId !== 'string' ||
    !(await ctx.authorizationService.canAccess(actor, 'read', instance))
  )
    return;
  const parent = await ctx.store.get(p.labwareId);
  if (!parent || !(await ctx.authorizationService.canAccess(actor, 'read', parent))) return;
  const designRevision = token(parent);
  const d = object(parent.payload);
  if (!designRevision) return;
  const spec = object(d.format);
  const topology = object(d.topology);
  const matches =
    d.kind === 'labware' &&
    d.labwareType === 'plate' &&
    spec.rows === grid.rows &&
    spec.cols === grid.columns &&
    (spec.wellCount === undefined || spec.wellCount === grid.rows * grid.columns);
  const defined =
    d.kind === 'labware-definition' &&
    object(d.ontology_ref).id === 'LWO:0000120' &&
    topology.addressing === 'grid' &&
    topology.rows === grid.rows &&
    topology.columns === grid.columns;
  if (!matches && !defined) return;
  return {
    recordId: instance.recordId,
    revision,
    designId: parent.recordId,
    designRevision,
    ...grid,
    label: typeof p.label === 'string' && p.label.trim() ? p.label.trim() : instance.recordId,
  };
}

export async function inventoryOffer(
  ctx: AppContext,
  actor: string,
  study: string,
  design: CllDesign,
  turn: string,
): Promise<CllDesign['inventory']> {
  const resource = design.review.resources?.find((r) => r.status === 'hypothetical');
  if (!resource?.grid || design.decisions.length || !design.review.readiness.planning) return;
  const plates: PlateBinding[] = [];
  try {
    for (const item of await ctx.store.list({ kind: 'labware-instance' })) {
      const plate = await candidate(ctx, actor, study, item, resource.grid);
      if (plate) plates.push(plate);
    }
  } catch {
    // A temporary inventory outage must not discard the design or offer a partial list.
    return {
      resourceId: resource.id,
      requestId: 'cll-' + design.revision + '-inventory-' + contentHash([turn, 'unavailable']),
      plates: [],
      unavailable: true,
    };
  }
  plates.sort((a, b) => a.recordId.localeCompare(b.recordId));
  return {
    resourceId: resource.id,
    requestId: 'cll-' + design.revision + '-inventory-' + contentHash([turn, plates]),
    plates,
  };
}

export async function selectedPlate(
  ctx: AppContext,
  actor: string,
  study: string,
  design: CllDesign,
  id: string,
) {
  const prior = design.inventory?.plates.find((p) => p.recordId === id);
  const resource = design.review.resources.find(
    (r) => r.id === design.inventory?.resourceId && r.status === 'hypothetical',
  );
  if (!prior || !resource?.grid) return undefined;
  const instance = await ctx.store.get(prior.recordId);
  const plate = instance && (await candidate(ctx, actor, study, instance, resource.grid));
  return plate && contentHash(plate) === contentHash(prior) ? plate : undefined;
}
