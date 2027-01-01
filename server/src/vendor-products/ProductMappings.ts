import type { ProductFact, ProductReview } from './types.js';

/** Carry reviewed values into a new extraction without assigning them the new
 * document's evidence. Fresh facts fill blanks; explicit edits keep precedence. */
export function retainProductMappings(incoming: ProductReview['mappings'], previous: ProductReview['mappings'], previousFacts: ProductFact[] = []) {
  const facts = new Map(previousFacts.map(fact => [fact.id, fact]));
  const groups = new Map<string, ProductReview['mappings']>();
  let result = incoming.map(row => {
    const excluded = previous.some(old => old.field === null && facts.get(old.factId)?.field === row.field && old.value === row.value);
    return excluded ? {...row, field: null} : row;
  });
  for (const row of previous) {
    if (!row.field) continue;
    groups.set(row.field, [...(groups.get(row.field) ?? []), row]);
  }
  for (const [field, rows] of groups) {
    const edited = rows.some(row => row.factId.startsWith('manual:') ? row.value !== ''
      : facts.has(row.factId) && (field !== facts.get(row.factId)!.field || row.value !== facts.get(row.factId)!.value));
    const fresh = result.filter(row => row.field === field && row.value !== '');
    const knownIdentity = ['vendor', 'catalog_number'].includes(field) && rows.some(row => row.value !== '');
    if (!edited && !knownIdentity && field !== 'package_size' && fresh.length) continue;
    const values = [...new Set([...rows, ...(!edited && field === 'package_size' ? fresh : [])].map(row => row.value).filter(value => value !== ''))];
    if (!edited && !values.length) continue;
    // Keep fresh citations for matching values and retain other reviewed values
    // as manual entries. Several retained package options need distinct row IDs.
    const seen = new Set(fresh.filter(row => values.includes(row.value)).map(row => row.value));
    result = result.filter(row => row.field !== field || values.includes(row.value));
    const missing = values.filter(value => !seen.has(value));
    result.push(...missing.map((value, index) => ({factId: `manual:${field}${index ? `:${index + 1}` : ''}`, field, value})));
    if (edited && !values.length) result.push({factId: `manual:${field}`, field, value: ''});
  }
  return result;
}
