// Pure module shared with the browser. Presentation never changes a stored quantity.
export const defaultSignificantDigits = 3;
export function displayResult(value: number, digits = defaultSignificantDigits) {
  const rounded = value.toPrecision(digits);
  return Number.isFinite(Number(rounded)) ? String(Number(rounded)) : rounded;
}

// A worksheet example is an approximate check, independent of the display preference.
export function compareExample(actual: number, expected: number, digits = 3) {
  const computed = displayResult(actual, digits);
  const reference = displayResult(expected, digits);
  const matches =
    Number.isFinite(actual) &&
    Number.isFinite(expected) &&
    (computed === reference ||
      Math.abs(actual - expected) <= 1e-9 * Math.max(Math.abs(actual), Math.abs(expected)));
  return { matches, computed, reference, digits };
}
