import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MaterialSearch } from './MaterialSearch'
import { resolveMaterial } from './resolvers'
import type { SlashResolverContext, SlashSuggestion } from './types'
vi.mock('./resolvers', () => ({ resolveMaterial: vi.fn() }))
afterEach(() => { cleanup(); vi.resetAllMocks() })
const row = (name: string, pinBottom = false): SlashSuggestion => ({ key: name, label: name, badge: 'Local', pinBottom, mention: { type: 'material', entityKind: 'material', id: `MAT-${name}`, label: name } })
it('keeps progressive results above the creation row and ignores late results after the query changes', async () => {
  let first: SlashResolverContext
  vi.mocked(resolveMaterial).mockImplementation(async (query, ctx) => {
    if (query === 'DMEM') { first = ctx; return [row('DMEM'), row('Create DMEM', true)] }
    return [row('Water')]
  })
  const select = vi.fn()
  render(<MaterialSearch initialQuery="DMEM" onSelect={select} />)
  await screen.findByRole('button', { name: /Create DMEM/ })
  act(() => first!.onUpdate?.([row('Remote DMEM')]))
  await screen.findByRole('button', { name: /Remote DMEM/ })
  expect(screen.getAllByRole('button').at(-1)?.textContent).toContain('Create DMEM')
  fireEvent.change(screen.getByRole('textbox', { name: 'Search materials' }), { target: { value: 'Water' } })
  await screen.findByRole('button', { name: /Water/ })
  expect(first!.signal.aborted).toBe(true)
  first!.onUpdate?.([row('Late DMEM')])
  await waitFor(() => expect(screen.queryByText('Late DMEM')).toBeNull())
  expect(select).not.toHaveBeenCalled()
})
it('shows a search failure without offering an unwritten result', async () => {
  vi.mocked(resolveMaterial).mockRejectedValue(new Error('Material search unavailable'))
  render(<MaterialSearch initialQuery="DMEM" onSelect={vi.fn()} />)
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Material search unavailable')
  expect(screen.queryByRole('listbox')).toBeNull()
})
it('makes vendor products discoverable separately from a long ontology list, without selecting or creating anything',async()=>{
 let context:SlashResolverContext
 const vendor:SlashSuggestion={...row('Vendor clofibrate'),key:'vendor-exa:https://vendor.example/clofibrate',badge:'Web',vendorCandidate:{id:'vendor',title:'Vendor clofibrate',url:'https://vendor.example/clofibrate',category:'catalog',source:'exa'}}
 vi.mocked(resolveMaterial).mockImplementation(async(_query,ctx)=>{context=ctx;return[row('Saved clofibrate'),{...row('Ontology clofibrate'),key:'ontology:TEST:1'},row('Create clofibrate',true)]})
 const select=vi.fn()
 render(<MaterialSearch initialQuery="clofibrate" onSelect={select}/>)
 await screen.findByRole('button',{name:/Saved clofibrate/})
 fireEvent.click(screen.getByRole('button',{name:/Vendor products/}))
 act(()=>{context.onVendorStatus?.('searching');context.onUpdate?.([vendor]);context.onVendorStatus?.('ready')})
 expect(await screen.findByRole('button',{name:/Vendor clofibrate/})).toBeEnabled()
 expect(screen.queryByRole('button',{name:/Ontology clofibrate/})).toBeNull()
 expect(screen.queryByRole('button',{name:/Create clofibrate/})).toBeNull()
 expect(select).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:/Saved locally/}))
 expect(screen.getByRole('button',{name:/Saved clofibrate/})).toBeEnabled()
 expect(screen.queryByRole('button',{name:/Vendor clofibrate/})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:/Vendor products/}))
 fireEvent.mouseDown(screen.getByRole('button',{name:/Vendor clofibrate/}))
 expect(select).toHaveBeenCalledWith(vendor)
})
it('discloses a rejected vendor key while keeping ontology and local results usable',async()=>{
 let context:SlashResolverContext
 vi.mocked(resolveMaterial).mockImplementation(async(_query,ctx)=>{context=ctx;return[row('Clofibrate')]})
 render(<MaterialSearch initialQuery="clofibrate" onSelect={vi.fn()}/>)
 await screen.findByRole('button',{name:/Clofibrate/})
 act(()=>context.onVendorStatus?.('key_rejected'))
 expect(await screen.findByText(/Vendor search.*key was rejected/i)).toBeTruthy()
 expect(screen.getByRole('button',{name:/Clofibrate/})).toBeEnabled()
})
