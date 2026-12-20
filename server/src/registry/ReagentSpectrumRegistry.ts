/**
 * Reagent spectrum registry (Controls Plan 3, M2).
 *
 * Vendor/ontology spectral metadata (Ex/Em nm) for reagents, authored as
 * declarative YAML data under schema/registry/reagent-spectra/ — never TS
 * constants (computable-lab Principles 1/9). The control translator uses it
 * to compare a recorded indicator's spectrum against an acquisition
 * channel; unknown spectra stay unknown (explicit gap), never guessed.
 */
import { z } from 'zod';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRegistryLoader, type RegistryLoader } from './RegistryLoader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const ReagentSpectrumSchema = z.object({
  kind: z.literal('reagent-spectrum'),
  id: z.string().regex(/^REAGSPEC-[A-Za-z0-9_-]+$/),
  name: z.string().min(1),
  /** Normalized (lowercase) names/labels this spectrum answers to. */
  match_names: z.array(z.string().min(1)).default([]),
  excitation_nm: z.number().positive().optional(),
  emission_nm: z.number().positive().optional(),
  /** Provenance of the numbers (e.g. vendor-metadata, ontology). */
  source: z.string().optional(),
  tags: z.array(z.string()).default([]),
});
export type ReagentSpectrum = z.infer<typeof ReagentSpectrumSchema>;

const DIR = resolve(__dirname, '../../../schema/registry/reagent-spectra');
let singleton: RegistryLoader<ReagentSpectrum> | null = null;
export function getReagentSpectrumRegistry(): RegistryLoader<ReagentSpectrum> {
  if (!singleton) {
    singleton = createRegistryLoader({
      kind: 'reagent-spectrum',
      directory: DIR,
      schema: ReagentSpectrumSchema,
    });
  }
  return singleton;
}

/** Normalize a recorded material name/label for spectrum matching. */
export function normalizeSpectrumName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Deterministic spectrum lookup for a recorded material name/label: an
 * entry matches when any declared match_name is a normalized substring of
 * the recorded name (or vice versa). More than one entry claiming the name
 * is ambiguity — reported, never guessed.
 */
export function findReagentSpectrum(name: string): ReagentSpectrum[] {
  const normalized = normalizeSpectrumName(name);
  if (!normalized) return [];
  return getReagentSpectrumRegistry().list().filter(entry =>
    entry.match_names.some(match => {
      const m = normalizeSpectrumName(match);
      return Boolean(m) && (normalized.includes(m) || m.includes(normalized));
    }));
}