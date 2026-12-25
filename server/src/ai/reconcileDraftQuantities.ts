/**
 * Reconcile the QUANTITY KIND on drafted add-material events against the unit
 * the biologist actually spoke.
 *
 * Observed defect (Brad, 2026-09-21): "Add 200 µL of DMEM" ghosted as 200
 * *counts* of DMEM. Root cause: the `materials[]` tool schema had a `count`
 * slot but no `volume` slot, so a volume-dosed material had no canonical
 * structured home for its amount and the model reached for `count`, dropping
 * the unit. `recoverInventedMaterialFields` then copied bare `count` into
 * `details.count` with no unit check.
 *
 * Sometimes additions are counts (10,000 HepG2 cells, 10 beads) and sometimes
 * they are volumes (200 µL of DMEM). The one trustworthy source of which is
 * WHICH is the biologist's own words, preserved in the prompt and the event
 * note. This module reads `N <unit>` out of those words for a material and
 * heals a draft that misfiled it:
 *
 *   words say a volume, event has a bare count (no volume)  → move to `volume`
 *   words say a volume, event has NO amount at all           → set `volume`
 *   words say a count, event has a volume (rare)             → move to `count`
 *
 * It never guesses: a volume unit must be present in the words, the numbers
 * must agree when an amount already exists, and a bare "100" with no unit is
 * left untouched (the review dialogue still sees it). Nothing is fabricated.
 */
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
type Dict = Record<string, unknown>;

type QuantityPolicy = {
  quantityStatementPatterns?: Record<string, string>;
  quantityAnswerPatterns?: Record<string, Record<string, {question: string; answer: string}>>;
};
export type AnswerTurns = readonly (readonly {question: string; value: string}[])[];

export function loadQuantityPolicy(): QuantityPolicy {
  return parse(readFileSync(new URL('../../../config/drafting/shorthand-drafting.yaml', import.meta.url), 'utf8'));
}

// Do not scan the question for numbers (examples are not answers), or trust
// model-generated request IDs. A compound question cannot assign a bare number.
export function answeredQuantities(verb: string, turns: AnswerTurns, policy: QuantityPolicy): Map<string, number> {
  const values = new Map<string, number>();
  if (!turns.length) return values;
  const rules = Object.entries(policy.quantityAnswerPatterns?.[verb] ?? {})
    .map(([argument, rule]) => ({argument, question: new RegExp(rule.question, 'i'), answer: new RegExp(rule.answer, 'i')}));
  for (const rule of rules) {
    // Newest first. A correction supersedes older evidence even when ambiguous.
    for (const turn of turns) {
      const matches = turn.filter(a => rule.question.test(a.question.trim()));
      if (!matches.length) continue;
      const match = matches[0]!;
      if (matches.length !== 1 || rules.some(other => other !== rule && other.question.test(match.question))) break;
      const raw = rule.answer.exec(match.value.trim())?.[1];
      if (raw && Number.isFinite(Number(raw))) values.set(rule.argument, Number(raw));
      break;
    }
  }
  return values;
}

/** Additional declared dimensions share this grounding seam. Undefined means
 * the argument retains the existing volume/count grammar. */
export function declaredQuantityIsStated(words:string, argument:string, value:number|undefined, answered?: number, policy = loadQuantityPolicy()):boolean|undefined {
  const pattern=policy.quantityStatementPatterns?.[argument];
  if(!pattern)return undefined;
  if(value===undefined)return false;
  const statements = [...words.matchAll(new RegExp(pattern,'gi'))];
  return statements.length ? statements.some(match=>Number(match[1])===value) : answered === value;
}

function asDict(value: unknown): Dict | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return asDict(value) as Record<string, unknown> | null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Volume-unit spellings a biologist actually types (µL, ul, ml, L, …). */
const quantityLexicon = parse(readFileSync(new URL('../../../config/drafting/quantity-lexicon.yaml',import.meta.url),'utf8')) as {scalarUnits:Record<string,string>;volumeUnits:Array<{unit:string;pattern:string;scale:number}>};
export const volumeUnitDefinition = (unit:string) => quantityLexicon.volumeUnits.find(entry=>new RegExp(`^(?:${entry.pattern})$`,'i').test(unit.trim()));
export function declaredQuantityUnit(argument:string):string|undefined { return quantityLexicon.scalarUnits[argument]; }
/** Count words after a number: cells, beads, particles, units, spheres,
 *  cycles (mix/pipette cycles — a count the turn can state in prose)… */
const COUNT_WORD_RE =
  /\b(cells?|beads?|particles?|units?|spheroids?|organoids?|colonies?|embryos?|blastocysts?|microcarriers?|microliters?|microlitres?|cycles?)\b/;

export function isVolumeUnit(unit: string): boolean {
  return !!volumeUnitDefinition(unit);
}

/** Collapse the volume-unit spellings to one canonical form ('uL' | 'mL' | 'L'). */
export function normalizeVolumeUnit(unit: string): string {
  return volumeUnitDefinition(unit)?.unit ?? unit.trim();
}

/** Parse a comma/space-grouped number the biologist typed ("10,000", "1.5"). */
function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export interface StatedQuantity {
  value: number;
  unit: string;
  kind: 'volume' | 'count';
}

/** The ONE amount-with-unit grammar, shared by `extractQuantity` and
 *  `clauseStatesKind` (ONE-grammar law — this list EXTENDS, never a second).
 *  Filler window requires a leading LETTER so a well-address digit (B2) can
 *  never be read as an amount — embedded digits in filler words (HepG2) are
 *  still allowed. Stateful /g: reset lastIndex before each scan. */
const tokenRe = new RegExp(String.raw`(\d[\d,\.]*(?:\.\d+)?)\s*(?:[a-zA-Z][a-zA-Z0-9]{0,23}\s+){0,2}(${quantityLexicon.volumeUnits.map(entry=>entry.pattern).join('|')}|cells?|beads?|particles?|units?|spheroids?|organoids?|colonies?|embryos?|blastocysts?|microcarriers?|cycles?)\b`,'gi');

/**
 * Find the `N <unit>` the biologist attached to a material in a sentence.
 * Returns null when no amount-with-unit is associated with that material.
 *
 * Association: the quantity token must sit near the material label (within a
 * ~90-char window), so "Add 200uL of DMEM" associates 200 µL with DMEM and a
 * sibling "…and 500 cells" doesn't bleed across materials in the same prompt.
 */
export function extractQuantity(sentence: string, materialLabel: string): StatedQuantity | null {
  if (!sentence) return null;
  const haystack = sentence;
  const label = materialLabel.trim();
  let best: StatedQuantity | null = null;
  let bestDist = Infinity;
  let match: RegExpExecArray | null;
  tokenRe.lastIndex = 0; // stateful /g — fresh scan each call

  while ((match = tokenRe.exec(haystack)) !== null) {
    const amount = parseAmount(match[1]!);
    if (amount === null) continue;
    const unitRaw = match[2]!;
    const volumeUnitMatch = isVolumeUnit(unitRaw);
    const countWord = COUNT_WORD_RE.test(unitRaw) ? unitRaw : null;
    if (!volumeUnitMatch && !countWord) continue;
    const kind: 'volume' | 'count' = volumeUnitMatch ? 'volume' : 'count';
    const unit = kind === 'volume'
      ? normalizeVolumeUnit(unitRaw)
      : countWord!.toLowerCase();

    // Distance from the material label to this token (0 when they overlap).
    const labelIdx = label ? haystack.toLocaleLowerCase().indexOf(label.toLocaleLowerCase()) : -1;
    const tokenIdx = match.index;
    let distance = Infinity;
    if (labelIdx >= 0) {
      distance = Math.abs(tokenIdx - labelIdx);
    } else if (!label) {
      distance = 0; // no label to anchor on: accept the first amount-with-unit
    }
    if (labelIdx >= 0 && distance > 90) continue; // a different material's amount
    if (distance < bestDist) {
      bestDist = distance;
      best = { value: amount, unit, kind };
    }
  }
  return best;
}

/** True when a material-less action's declared-`kind` slot is STATED — the
 *  DEFAULT-KEEP rule (cycle 9 unit 1 / c8; R1.2: never strip a volume the
 *  scientist actually stated): EITHER (A) VALUE-MATCH — the turn carries an
 *  amount-with-unit of `kind` whose amount EQUALS `slotValue` (the
 *  scientist's number, present in their own words, whatever clause owns it)
 *  — OR (B) the clause rule (cycle 7 unit 2 / D1; cycle 11 / c10 D1+D2) — a
 *  CLAUSE naming the action's verb carries an amount-with-unit of `kind`,
 *  and when `slotValue` is provided that amount's parsed value EQUALS
 *  `slotValue` (the value-INDEPENDENT clause arm over-KEPT a not-in-turn
 *  number — c10 D2; with no `slotValue` the added value-check is inert
 *  but clause segmentation differs from c9 (splitter changed — c12 D1);
 *  that path is unreachable from production (sole caller always supplies
 *  `slotValue`). Clause boundary (c8 D2 + c10 D1):
 *  sentence punctuation (with OR without following whitespace), `,`/`;`, a
 *  newline, a tab, `&`, and the case-insensitive `then`/`and`/`plus`/`to`
 *  junction. Over-KEEP of an unrelated SAME-NUMBER amount (the VALUE-MATCH
 *  arm) is the accepted friction-first trade; over-KEEP of a number NOT in
 *  the turn and over-STRIP of a stated amount are defects. Reuses the ONE
 *  grammar via `tokenRe` — no second grammar, no special-case table. */
export function clauseStatesKind(
  words: string,
  verb: string,
  kind: 'volume' | 'count',
  slotValue?: number,
  slotUnit?: string,
): boolean {
  const stem = (verb.split('_')[0] ?? verb).trim();
  if (!stem || !words) return false;
  const verbRe = new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\\\$&')}\\b`, 'i');
  const clauses = words
    .split(/(?<=[.!?])\s*|[,;]+|\n+|\t+|&|\b(?:then|and|plus|to)\b/i)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  const statedInClause = clauses.some((clause) => {
    if (!verbRe.test(clause)) return false;
    tokenRe.lastIndex = 0; // stateful /g — fresh scan each clause
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(clause)) !== null) {
      const amount = parseAmount(m[1]!);
      if (amount === null) continue;
      // c10 D2 (cycle 11): when the slot's value is known, the clause arm is
      // the VALUE-MATCH restricted to the verb clause — a same-kind amount
      // keeps the slot only when its parsed value EQUALS the slot value.
      // `slotValue === undefined` makes the added value-check inert; but
      // clause segmentation differs from c9 (splitter changed — c12 D1) so
      // a decimal can fragment via the no-whitespace punctuation arm.
      // Production never reaches this path (sole caller supplies slotValue).
      const scale = slotUnit ? volumeUnitDefinition(m[2]!)?.scale : undefined;
      const targetScale = slotUnit ? volumeUnitDefinition(slotUnit)?.scale : undefined;
      const comparableAmount = scale && targetScale ? amount*scale/targetScale : amount;
      if (slotValue !== undefined && comparableAmount !== slotValue) continue;
      const volumeUnit = isVolumeUnit(m[2]!);
      if (volumeUnit === (kind === 'volume')) return true;
    }
    return false;
  });
  if (statedInClause) return true;
  if (slotValue === undefined) return false;
  tokenRe.lastIndex = 0; // stateful /g — fresh scan of the whole turn
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(words)) !== null) {
    const amount = parseAmount(m[1]!);
    const scale = slotUnit ? volumeUnitDefinition(m[2]!)?.scale : undefined;
    const targetScale = slotUnit ? volumeUnitDefinition(slotUnit)?.scale : undefined;
    if ((amount!==null && scale && targetScale ? amount*scale/targetScale : amount) !== slotValue) continue;
    const volumeUnit = isVolumeUnit(m[2]!);
    if (volumeUnit === (kind === 'volume')) return true;
  }
  return false;
}

export interface QuantityReconciliation {
  events: unknown[];
  notes: string[];
}

function materialLabelOfEvent(details: Dict): string {
  const ref = asDict(details['material_ref']);
  if (ref) {
    const direct = asString(ref['label']);
    if (direct) return direct;
    const mint = asDict(ref['mint']);
    if (mint) {
      const m = asString(mint['label']);
      if (m) return m;
    }
    const id = asString(ref['id']);
    if (id.startsWith('mint:')) return id.slice('mint:'.length).trim();
  }
  return '';
}

function numericValue(details: Dict, key: string): number | null {
  const v = details[key];
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  return null;
}

/**
 * Heal drafted add-material events whose quantity kind disagrees with the unit
 * the biologist spoke. `prompts` = the user's utterance(s) plus the event notes
 * (the event note routinely preserves "Adding 200 µL of DMEM" even when the
 * structured field dropped the unit).
 */
export function reconcileDraftQuantities(events: readonly unknown[], prompts: readonly string[]): QuantityReconciliation {
  const notes: string[] = [];
  const allPrompts = prompts.filter((p): p is string => typeof p === 'string' && p.length > 0);

  const out = events.map((rawEvent) => {
    const event = asDict(rawEvent);
    if (!event) return rawEvent;
    if (asString(event['verb']) !== 'add_material' && asString(event['event_type']) !== 'add_material') return rawEvent;
    const details = asRecord(event['details']);
    if (!details) return rawEvent;

    const label = materialLabelOfEvent(details);
    if (!label) return rawEvent;

    for (const note of allPrompts) {
      const stated = extractQuantity(note, label);
      if (!stated) continue;
      let changed = false;
      const next: Record<string, unknown> = { ...details };

      if (stated.kind === 'volume') {
        const existingVolume = asDict(next['volume']);
        if (existingVolume && typeof existingVolume['value'] === 'number' && asString(existingVolume['unit'])) {
          continue; // already correct
        }
        const existingCount = numericValue(next, 'count');
        if (existingCount === null) {
          // NO amount at all — the words carry it. Set it (not fabrication: the
          // biologist said it).
          next['volume'] = { value: stated.value, unit: stated.unit };
          changed = true;
        } else if (existingCount === stated.value) {
          // The model misfiled the volume as a count (or vice-versa) AND the
          // numbers agree — close the loop.
          next['volume'] = { value: stated.value, unit: stated.unit };
          delete next['count'];
          changed = true;
        }
        // numbers disagree → do not guess; leave for the review dialogue.
      } else {
        const existingVolumeValue = numericValue(details, 'volume');
        if (existingVolumeValue !== null && existingVolumeValue !== stated.value) continue;
        const existingCount = numericValue(next, 'count');
        if (existingCount === null || existingCount === stated.value) {
          next['count'] = stated.value;
          if (existingVolumeValue !== null) delete next['volume'];
          changed = true;
        }
      }

      if (changed) {
        const kindWord = stated.kind === 'volume'
          ? `${stated.value} ${stated.unit}`
          : `${stated.value} ${stated.unit} (per addition)`;
        notes.push(
          `The biologist said "${kindWord}" for ${label}; I moved it to the '${stated.kind}' quantity field in the draft.`,
        );
        return { ...event, details: next };
      }
    }
    return rawEvent;
  });

  return { events: out, notes };
}

// Accept only explicit per-destination statements with an exact material name.
// A concentration, a nearby number or an example is not an absolute count.
export function destinationCounts(words:string) {
  const counts=new Map<string,number[]>();
  for(const match of words.matchAll(new RegExp(tokenRe.source,'gi'))) {
    const before=words.slice(0,match.index).split(/[.!?;\n]/).at(-1)!.trim();
    const after=words.slice(match.index!+match[0].length);
    if (!COUNT_WORD_RE.test(match[2]!.toLowerCase()) || isVolumeUnit(match[2]!)) continue;
    if (!/^(?:each|every) well (?:will have|has|contains|should have)$/i.test(before) &&
        !(/^(?:add|seed|use)?$/i.test(before) && /^\s+per well\b/i.test(after))) continue;
    if (!/^\s*(?:[.,;!]|$|per well\b)/i.test(after)) continue;
    const label=match[0].slice(match[1]!.length).trim().toLowerCase();
    const amount=parseAmount(match[1]!);
    if(amount && Number.isSafeInteger(amount)) counts.set(label,[...counts.get(label)??[],amount]);
  }
  return counts;
}
