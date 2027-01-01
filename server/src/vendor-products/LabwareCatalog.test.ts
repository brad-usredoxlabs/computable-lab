import { it, expect } from 'vitest';
import { catalogListings } from './LabwareCatalog.js';

const title = '96-well plate';
it('requires an official product URL, respects plate size and treatment and deduplicates', () => {
  const hit = { title: '3595 | 96-well plate', url: 'https://ecatalog.corning.com/en/p/3595' };
  expect(
    catalogListings(
      'corning',
      title + ' treated',
      [
        hit,
        hit,
        { title, url: 'https://ecatalog.corning.com.example.org/p/123' },
        { title: '384 well plate', url: 'https://ecatalog.corning.com/en/p/123' },
        { title: '96-well plate untreated', url: 'https://ecatalog.corning.com/en/p/456' },
      ],
      10,
    ),
  ).toEqual([{ vendor: 'corning', name: title, catalogNumber: '3595', productUrl: hit.url }]);
});
it('preserves leading zeros on Fisher products', () => {
  const url = 'https://www.fishersci.com/shop/products/plates/07200566';
  expect(catalogListings('fisher', title, [{ title, url }], 10)[0]?.catalogNumber).toBe('07200566');
});
it('uses VWR order numbers and drops family IDs and tracking', () => {
  const url = 'https://us-prod2.vwr.com/store/catalog/product.jsp?catalog_number=104027-340';
  expect(
    catalogListings(
      'vwr',
      title,
      [
        { title, url: url + '&rId=1' },
        { title, url: 'https://www.vwr.com/store/product/123/plates' },
      ],
      10,
    ),
  ).toEqual([{ vendor: 'vwr', name: title, catalogNumber: '104027-340', productUrl: url }]);
});
it('separates Thomas variants from manufacturer numbers on the same page', () => {
  const url = 'https://www.thomassci.com/p/plates';
  const text =
    'Thomas No.\n: 6905A11\nMfr. No.\n: 143761\nDescription\n: Flat\nThomas No.: 6905A12\nDescription: Round';
  expect(catalogListings('thomas', title, [{ title, url, text }], 10).map((x) => x.catalogNumber)).toEqual([
    '6905A11',
    '6905A12',
  ]);
});
