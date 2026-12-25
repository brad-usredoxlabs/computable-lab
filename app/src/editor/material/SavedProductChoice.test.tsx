import {expect,it,vi} from 'vitest'
import {render,screen,fireEvent} from '@testing-library/react'
import {apiClient} from '../../shared/api/client'
import {savedProductMatch,SavedProductChoice} from './SavedProductChoice'
const hit={id:'hit',title:'Vendor listing',url:'https://vendor.example/p',category:'catalog' as const,source:'exa' as const}
const record={recordId:'VPR-one',payload:{kind:'vendor-product',name:'Saved product',vendor:'Vendor',product_url:hit.url,catalog_number:'1',material_ref:{id:'MAT-one'}}}
it('only shortcuts unambiguous linked matches without conflicting catalog information',()=>{
 expect(savedProductMatch([record,record],hit,[])).toBeUndefined()
 expect(savedProductMatch([record],hit,[{factId:'a',field:'catalog_number',value:'2'}])).toBeUndefined()
 expect(savedProductMatch([{...record,payload:{...record.payload,material_ref:null}}],hit,[])).toBeUndefined()
 expect(savedProductMatch([record],{...hit,url:'different'},[{factId:'a',field:'catalog_number',value:'1'},{factId:'b',field:'vendor',value:'vendor'}])).toEqual(record)
})
it('waits for explicit selection and never mounts the extraction form for a saved match',async()=>{
 const list=vi.spyOn(apiClient,'listRecordsByKind').mockResolvedValue({records:[record as never],total:1})
 const choose=vi.fn().mockResolvedValue(undefined)
 try {
  render(<SavedProductChoice candidate={hit} mappings={[]} choose={choose} back={vi.fn()}>{()=> 'Full review'}</SavedProductChoice>)
  const button=await screen.findByText('Use saved product')
  expect(screen.queryByText('Full review')).toBeNull()
  expect(choose).not.toHaveBeenCalled()
  fireEvent.click(button)
  expect(choose).toHaveBeenCalledWith(expect.objectContaining({id:record.recordId}))
 } finally {list.mockRestore()}
})
