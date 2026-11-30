import {afterEach,expect,it,vi} from 'vitest';
import yaml from 'yaml';
import {parseRecord} from './RecordParser.js';
afterEach(()=>vi.restoreAllMocks());
const content=(title='Original')=>`$schema: https://example.test/study
kind: study
recordId: STU-PARSER-CACHE-CONTRACT
title: ${title}
nested:
  values: [1, 2]
`;
it('avoids repeated YAML decoding while isolating mutable callers',()=>{
 const parse=vi.spyOn(yaml,'parse'),first=parseRecord(content(),'records/study/cache-contract.yaml');
 (first.envelope!.payload as any).nested.values.push(3);
 const again=parseRecord(content(),'records/study/cache-contract.yaml');
 expect((again.envelope!.payload as any).nested.values).toEqual([1,2]);expect(parse).toHaveBeenCalledTimes(1);
});
it('uses current bytes and current path instead of a stale record-id entry',()=>{
 const original=parseRecord(content(),'records/study/source-a.yaml'),changed=parseRecord(content('Edited'),'records/study/source-a.yaml'),moved=parseRecord(content('Edited'),'records/study/source-b.yaml');
 expect((original.envelope!.payload as any).title).toBe('Original');expect((changed.envelope!.payload as any).title).toBe('Edited');expect(moved.envelope!.meta?.path).toBe('records/study/source-b.yaml');
 expect(parseRecord('invalid: [','records/study/source-a.yaml').success).toBe(false);
});
