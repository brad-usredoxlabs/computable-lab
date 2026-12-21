import {it,expect,vi} from 'vitest'
import {render,fireEvent,screen} from '@testing-library/react'
import {CatalogPicker,categoryPath} from './CatalogPicker'
vi.mock('../../shared/api/client',()=>({request:async()=>({choices:[{title:'Example',catalog:'A123',url:'https://www.thermofisher.com/order/catalog/product/A123'}]})}))
it('waits for the specific catalog choice and passes its product URL',async()=>{
  const url='https://www.thermofisher.com/search/browse/category/us/en/123'
  const onPick=vi.fn()
  expect(categoryPath(url)).toBe('us-en-123')
  expect(categoryPath('https://elsewhere.example/search/browse/category/us/en/123')).toBeUndefined()
  render(<CatalogPicker path={categoryPath(url)!} candidate={{id:url,url,title:'Listing',source:'exa',category:'catalog'}} onPick={onPick} onBack={vi.fn()}/>)
  const button=await screen.findByRole('button',{name:'Example · A123'})
  expect(onPick).not.toHaveBeenCalled()
  fireEvent.click(button)
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({url:'https://www.thermofisher.com/order/catalog/product/A123'}))
})
