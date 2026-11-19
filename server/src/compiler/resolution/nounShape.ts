/**
 * SH-QA-3 — the noun-shape DATA (OQ1 ruling): what counts as a CURIE-worthy
 * lab term vs a prose sentence is DECLARED policy, not a TypeScript branch.
 *
 * The policy lives in the drafting-config home named by NOUN_SHAPE_POLICY_PATH
 * below under a `nounShape:` section (the per-call drafting-config precedent —
 * never process-cached, so a data edit needs no stack restart; the cue loader
 * is the sibling idiom). It declares:
 *   • `mintRefusePatterns:` — sentence-shape DATA patterns seeded ONLY by what
 *     the RED plan pins (a ratio blob naming a word after it, a spaced
 *     percentage naming a word after it, a prose connective flanked by words);
 *   • `connectives:` — the words the redundancy residue step (mixtureLabel
 *     Redundancy) may delete as glue.
 *
 * A label is MINT-REFUSED when it matches a DATA pattern. A cue hit alone must
 * NOT refuse mint — the sibling canon formulations hit the " in " cue and are
 * legitimately mintable when unbound; the refusal is keyed on sentence SHAPE,
 * never on " in " or "%" alone. The refusal never removes the QUESTION — only
 * the mint affordance.
 *
 * Loader contract (cue-loader parity): malformed DATA THROWS naming the path;
 * an absent `nounShape:` section ⇒ null ⇒ NO refusals (disclosed, silent-off).
 * Zero phrase literals in TypeScript: the TS knows only "this label matches a
 * DATA pattern".
 */
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

const NOUN_SHAPE_POLICY_PATH = new URL('../../../../config/drafting/shorthand-drafting.yaml', import.meta.url);

export interface NounShapePolicy {
  /** Compiled sentence-shape patterns (DATA regexes from the YAML). */
  mintRefusePatterns: readonly RegExp[];
  /** DATA connective words (lowercased) the residue step may delete. */
  connectives: ReadonlySet<string>;
  /** Compiled quantity/unit residue patterns (DATA): glue the residue step
   *  may also delete (bare counts, unit abbreviations). */
  residueIgnorePatterns: readonly RegExp[];
  /** Quantity text can be removed only when it matches a declared component value and unit. */
  declaredQuantityResidues?: readonly {
    valuePath: string;
    unitPath: string;
    pattern: RegExp;
    unitAliases: Readonly<Record<string, string>>;
  }[];
  /** FIX c2/D3 (DATA): the vocabulary `domain:` values whose scalar args the
   *  redundancy strip may touch. Absent section ⇒ no confinement (silent-off
   *  parity). The TS never names a domain — it reads this set. */
  stripDomains: ReadonlySet<string> | null;
  /** FIX c2/D1 (DATA): the replay bar's prose-blob DETECTOR patterns —
   *  deliberately INDEPENDENT of mintRefusePatterns so an evidence bar can
   *  fail a blob the mint gate happens to miss. */
  blobDetectPatterns: readonly RegExp[];
}

/** Load + validate the `nounShape:` section PER call. Absent file or absent
 *  section ⇒ null (NO refusals). A present-but-malformed section throws,
 *  naming the path (malformed DATA is not an off-state). */
export function loadNounShape(path: URL | string = NOUN_SHAPE_POLICY_PATH): NounShapePolicy | null {
  const displayPath = String(path);
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`noun-shape data unreadable: ${error instanceof Error ? error.message : String(error)} (${displayPath})`);
  }
  if (raw === undefined || raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const section = (raw as Record<string, unknown>).nounShape;
  if (section === undefined || section === null) return null;
  if (typeof section !== 'object' || Array.isArray(section)) {
    throw new Error(`noun-shape data (${displayPath}): \`nounShape:\` must be an object`);
  }
  const patterns = (section as Record<string, unknown>).mintRefusePatterns;
  const connectives = (section as Record<string, unknown>).connectives;
  const residueIgnore = (section as Record<string, unknown>).residueIgnorePatterns;
  const stripDomainsRaw = (section as Record<string, unknown>).stripDomains;
  const blobDetectRaw = (section as Record<string, unknown>).blobDetectPatterns;
  if (patterns === undefined && connectives === undefined) return null;
  if (!Array.isArray(patterns) || patterns.length === 0 || !patterns.every((p) => typeof p === 'string' && p.trim().length > 0)) {
    throw new Error(`noun-shape data (${displayPath}): \`nounShape.mintRefusePatterns\` must be a non-empty string list`);
  }
  const compileList = (raw: unknown, key: string): RegExp[] => {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || !raw.every((p) => typeof p === 'string' && p.trim().length > 0)) {
      throw new Error(`noun-shape data (${displayPath}): \`nounShape.${key}\` must be a string list`);
    }
    return raw.map((pattern) => {
      try {
        return new RegExp(String(pattern), 'iu');
      } catch (error) {
        throw new Error(
          `noun-shape data (${displayPath}): invalid ${key} entry "${pattern}": `
          + `${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });
  };
  const compiled = compileList(patterns, 'mintRefusePatterns');
  const residueIgnorePatterns = compileList(residueIgnore, 'residueIgnorePatterns');
  const quantityRaw = (section as Record<string, unknown>).declaredQuantityResidues;
  if (quantityRaw !== undefined && !Array.isArray(quantityRaw)) {
    throw new Error(`noun-shape data (${displayPath}): declaredQuantityResidues must be a list`);
  }
  const declaredQuantityResidues = Array.isArray(quantityRaw) ? quantityRaw : [];
  const quantities = declaredQuantityResidues.map(raw => {
    const rule = raw as Record<string, unknown>;
    if (!rule || typeof rule.valuePath !== 'string' || !rule.valuePath.trim() || typeof rule.unitPath !== 'string' || !rule.unitPath.trim() || typeof rule.pattern !== 'string') {
      throw new Error(`noun-shape data (${displayPath}): quantity residues require valuePath, unitPath and pattern`);
    }
    const aliases = rule.unitAliases ?? {};
    if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases) || !Object.values(aliases).every(value => typeof value === 'string')) {
      throw new Error(`noun-shape data (${displayPath}): quantity unitAliases must map strings to strings`);
    }
    const pattern = compileList([rule.pattern], 'declaredQuantityResidues')[0]!;
    return { valuePath: rule.valuePath, unitPath: rule.unitPath, pattern, unitAliases: aliases as Record<string, string> };
  });
  const blobDetectPatterns = compileList(blobDetectRaw, 'blobDetectPatterns');
  let stripDomains: ReadonlySet<string> | null = null;
  if (stripDomainsRaw !== undefined) {
    if (!Array.isArray(stripDomainsRaw) || !stripDomainsRaw.every((d) => typeof d === 'string' && d.trim().length > 0)) {
      throw new Error(`noun-shape data (${displayPath}): \`nounShape.stripDomains\` must be a string list`);
    }
    stripDomains = new Set(stripDomainsRaw.map((d) => String(d).trim().toLowerCase()));
  }
  const words = new Set<string>();
  if (connectives !== undefined) {
    if (!Array.isArray(connectives) || !connectives.every((w) => typeof w === 'string' && w.trim().length > 0)) {
      throw new Error(`noun-shape data (${displayPath}): \`nounShape.connectives\` must be a string list`);
    }
    for (const word of connectives) words.add(word.trim().toLowerCase());
  }
  return { mintRefusePatterns: compiled, connectives: words, residueIgnorePatterns, stripDomains, blobDetectPatterns, declaredQuantityResidues: quantities };
}

/** FIX c2/D1: the replay bar's prose-blob DETECTOR — keyed on the DATA
 *  `blobDetectPatterns`, deliberately INDEPENDENT of `isMintableLabel` (the
 *  mint gate). A label matching ANY blob pattern is blob-shaped evidence, so
 *  an evidence bar can fail a blob even when the mint gate happens to allow
 *  it. Absent patterns ⇒ nothing detected (silent-off parity). */
export function isBlobShapedLabel(label: string, shape: NounShapePolicy | null): boolean {
  if (!shape || shape.blobDetectPatterns.length === 0) return false;
  const normalized = label.trim().replace(/\s+/gu, ' ').toLowerCase();
  if (!normalized) return false;
  return shape.blobDetectPatterns.some((pattern) => pattern.test(normalized));
}

/** The shared mint gate BOTH offer surfaces call (engine unknown-noun arm +
 *  the chat card map): a label is mintable unless a DATA sentence-shape
 *  pattern refuses it. An absent policy (null) ⇒ everything mintable (NO
 *  refusals). Cue membership is NOT consulted here — a cue hit never refuses
 *  mint (the sibling canon formulations stay mintable). */
export function isMintableLabel(label: string, shape: NounShapePolicy | null): boolean {
  if (!shape) return true;
  const normalized = label.trim().replace(/\s+/gu, ' ').toLowerCase();
  if (!normalized) return false;
  return !shape.mintRefusePatterns.some((pattern) => pattern.test(normalized));
}
