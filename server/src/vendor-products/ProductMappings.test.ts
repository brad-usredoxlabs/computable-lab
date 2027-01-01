import { expect, it } from 'vitest';
import { retainProductMappings } from './ProductMappings.js';
import { vendorProductUrlIdentity } from './VendorDocumentRegistry.js';

it('retains vendor, catalog and package choices without assigning them new document evidence', () => {
  const chemical = { factId: 'cas-new', field: 'cas_number', value: '41859-67-0' };
  const previous = [
    { factId: 'manual:vendor', field: 'vendor', value: 'Sigma' },
    { factId: 'catalog-old', field: 'catalog_number', value: 'B7273' },
    { factId: 'package-old', field: 'package_size', value: '100 mg' },
  ];
  expect(retainProductMappings([chemical], previous)).toEqual([chemical,
    { factId: 'manual:vendor', field: 'vendor', value: 'Sigma' },
    { factId: 'manual:catalog_number', field: 'catalog_number', value: 'B7273' },
    { factId: 'manual:package_size', field: 'package_size', value: '100 mg' },
  ]);
});

it('fills an earlier blank with fresh extraction and preserves an explicit corrected value', () => {
  const incoming = [{ factId: 'cas-new', field: 'cas_number', value: '41859-67-0' }];
  expect(retainProductMappings(incoming, [{ factId: 'manual:cas_number', field: 'cas_number', value: '' }])).toEqual(incoming);
  expect(retainProductMappings(incoming, [{ factId: 'cas-old', field: 'cas_number', value: 'reviewed CAS' }], [
    { id: 'cas-old', field: 'cas_number', value: '41859-67-0', evidence: { sourceId: 'old-source', page: 1, quote: '41859-67-0' } },
  ])).toEqual([{ factId: 'manual:cas_number', field: 'cas_number', value: 'reviewed CAS' }]);
});

it('takes vendor and catalog identity only from a registered product URL and leaves size unspecified', () => {
  expect(vendorProductUrlIdentity('https://www.sigmaaldrich.com/US/en/product/sigma/b7273')).toEqual({ vendor: 'Sigma-Aldrich', catalog_number: 'B7273' });
  expect(vendorProductUrlIdentity('https://other.example/product/sigma/b7273')).toEqual({});
  expect(vendorProductUrlIdentity('https://www.sigmaaldrich.com/search?q=/product/sigma/b7273')).toEqual({});
});

it('keeps known catalog identity when a new document describes another variant', () => {
  expect(retainProductMappings([{factId:'new',field:'catalog_number',value:'OTHER-1'}], [{factId:'old',field:'catalog_number',value:'CHOSEN-2'}])).toEqual([{factId:'manual:catalog_number',field:'catalog_number',value:'CHOSEN-2'}]);
});

it('retains multiple package options and explicit exclusions across another extraction', () => {
  const previous = [{factId:'size-1',field:'package_size',value:'500 mL'},{factId:'size-2',field:'package_size',value:'1 L'},{factId:'grade-old',field:null,value:'Technical'}];
  const oldFacts = [{id:'grade-old',field:'grade',value:'Technical',evidence:{sourceId:'old',page:1,quote:'Technical'}}];
  expect(retainProductMappings([{factId:'grade-new',field:'grade',value:'Technical'}], previous, oldFacts)).toEqual([
    {factId:'grade-new',field:null,value:'Technical'},
    {factId:'manual:package_size',field:'package_size',value:'500 mL'},
    {factId:'manual:package_size:2',field:'package_size',value:'1 L'},
  ]);
});

it('adds new package sizes without losing available sizes omitted by a later source', () => {
  const result=retainProductMappings([{factId:'size-new',field:'package_size',value:'4 L'}], [{factId:'size-old',field:'package_size',value:'1 L'}]);
  expect(result.filter(row=>row.field==='package_size').map(row=>row.value)).toEqual(['4 L','1 L']);
});
