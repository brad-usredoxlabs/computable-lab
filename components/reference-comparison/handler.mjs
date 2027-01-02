// Decimal exponent shifts avoid intermediate binary rounding at an included endpoint.
const powers = new Map([['g/L', 0], ['mg/L', -3], ['ug/L', -6], ['µg/L', -6]])
export default function compare({reading: original, unit: from, range_unit: unit, lower, upper, include_lower, include_upper}) {
  if (!powers.has(from) || !powers.has(unit)) throw Error('Unsupported concentration unit')
  const [digits, exponent = '0'] = String(original).split('e')
  const reading = Number(digits + 'e' + (Number(exponent) + powers.get(from) - powers.get(unit)))
  if (!Number.isFinite(reading) || (original !== 0 && reading === 0)) throw Error('Conversion out of range')
  const below = reading < lower || (reading === lower && !include_lower)
  const above = reading > upper || (reading === upper && !include_upper)
  return {reading, unit, lower, upper, include_lower, include_upper,
    relation: below ? 'below' : above ? 'above' : 'within',
    distance: below ? lower - reading : above ? reading - upper : 0}
}
