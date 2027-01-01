import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
export const quantityLexicon = parse(
  readFileSync(new URL('../../../../config/drafting/quantity-lexicon.yaml', import.meta.url), 'utf8'),
) as {
  calculationUnits?: Record<string, string>;
  scalarUnits: Record<string, string>;
  volumeUnits: Array<{ unit: string; pattern: string; scale: number }>;
};
export const volumeUnitDefinition = (unit: string) =>
  quantityLexicon.volumeUnits.find((entry) => new RegExp(`^(?:${entry.pattern})$`, 'i').test(unit.trim()));
export function declaredQuantityUnit(argument: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(quantityLexicon.scalarUnits, argument)
    ? quantityLexicon.scalarUnits[argument]
    : undefined;
}
export function calculationUnit(argument: string) {
  const units = quantityLexicon.calculationUnits;
  return (
    declaredQuantityUnit(argument) ??
    (units && Object.prototype.hasOwnProperty.call(units, argument) ? units[argument] : undefined)
  );
}
