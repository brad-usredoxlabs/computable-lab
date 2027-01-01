import type { SpineKind } from './RecordCreatePanel'

/**
 * Spine recordId prefix convention — the panel's EXISTING id-minting
 * mechanism, SPINE-ONLY (GC-16 FIX RUN 2, adversarial defect 4; provisional
 * default D-A, pending the id-mint ruling): the knowledge kinds get NO
 * client-minted id. The previous FIX RUN 1 extended this table to
 * claim/assertion/evidence — a new TypeScript copy of domain vocabulary keyed
 * by schema kind, which the repo's own OQ-3 ruling (RecordRegistryPage.tsx
 * "The Hard Boundary") names the anti-pattern. Knowledge ids are now the
 * AUTHOR's: the form exposes the schema-declared `id` field and the server's
 * required-check (Ajv) speaks. The spine keeps its pre-existing client-side
 * recordId mint (the spine is the panel's original authoring surface and its
 * behavior is unchanged by this fix).
 */
const SPINE_ID_PREFIXES: Record<SpineKind, string> = {
  study: 'STU',
  experiment: 'EXP',
  run: 'RUN',
}

/** Slug a title for use inside a recordId / shortSlug. */
export function slugify(title: string, max: number): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, max)
}

/**
 * recordId = PREFIX-slug-rand (e.g. EXP-dose-response-k3f2) — the spine's
 * EXISTING client-side recordId mint, following the records tree's STU-/EXP-
 * style. The random suffix is fixed per panel mount so typing the title
 * doesn't churn the id. SPINE-ONLY (GC-16 FIX RUN 2, defect 4, provisional
 * D-A): returns null for a non-spine kind — knowledge records get no
 * client-fabricated id; the author supplies the schema-declared `id`.
 */
export function generateSpineRecordId(nodeType: SpineKind, title: string, rand: string): string {
  const prefix = SPINE_ID_PREFIXES[nodeType]
  const slug = slugify(title, 24) || 'untitled'
  return `${prefix}-${slug}-${rand}`
}
