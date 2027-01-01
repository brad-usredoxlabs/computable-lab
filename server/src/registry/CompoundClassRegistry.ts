import { z } from 'zod';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRegistryLoader, type RegistryLoader } from './RegistryLoader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const Candidate = z.object({
  compoundId: z.string(),
  name: z.string(),
  notes: z.string().optional(),
  // GC standard libraries carry the certificate composition per component.
  chain: z.string().optional(),
  cas: z.string().optional(),
  fractionPercent: z.number().optional(),
  /** The structural (fatty-acid) nomenclature, e.g. "C18:2 (c9,c12)". */
  structuralNomenclature: z.string().optional(),
  /** Supplier reference elution time for the standard (NOT a measurement). */
  referenceRtMin: z.number().optional(),
  /** Labelled ampoule concentration of the component. */
  concentrationMgPerMl: z.number().optional(),
  /** Earlier ids this component was known by (older saved assignments). */
  aliases: z.array(z.string()).optional(),
});

export const CompoundClassSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  candidates: z.array(Candidate).min(1),
  chebi_ids: z.array(z.string().regex(/^CHEBI:\d+$/)).optional(),
  // ---- GC-FID standard library declarations (optional) ----
  // `gcLibrary: true` marks this class as a GC-FID standard the GC
  // standard-review surface may offer. Everything else is declarative data:
  // the certificate composition, its fraction basis, components that cannot
  // be determined in the stated analysis, and the DECLARED elution-order
  // assumption (never inferred from line order).
  gcLibrary: z.boolean().optional(),
  standard: z
    .object({
      supplier: z.string().optional(),
      catalogNumber: z.string().optional(),
      name: z.string().optional(),
      fractionBasis: z.string().optional(),
      lot: z.string().nullable().optional(),
      certificate: z.string().nullable().optional(),
    })
    .optional(),
  unavailable: z
    .array(
      z.object({
        label: z.string(),
        chain: z.string().optional(),
        reason: z.string(),
        note: z.string().optional(),
      }),
    )
    .optional(),
  elutionOrderAssumption: z.string().optional(),
  suggestedElutionOrder: z.array(z.string()).optional(),
  referenceTable: z
    .object({ source: z.string().optional(), note: z.string().optional() })
    .optional(),
  // Declared STARTING analysis settings for this standard. Suggestions with a
  // reason attached — the surface must show them, never apply them silently.
  // The solvent region is deliberately absent: it depends on the run's own
  // temperature program and column, so it is declared per analysis.
  integrationDefaults: z
    .object({
      areaRejectPaS: z.number().nonnegative().optional(),
      note: z.string().optional(),
    })
    .optional(),
});
export type CompoundClass = z.infer<typeof CompoundClassSchema>;

const DIR = resolve(__dirname, '../../../schema/registry/compound-classes');
let singleton: RegistryLoader<CompoundClass> | null = null;
export function getCompoundClassRegistry(): RegistryLoader<CompoundClass> {
  if (!singleton) {
    singleton = createRegistryLoader({ kind: 'compound-class', directory: DIR, schema: CompoundClassSchema });
  }
  return singleton;
}
