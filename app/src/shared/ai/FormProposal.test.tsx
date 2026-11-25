import {it,expect,vi,afterEach} from 'vitest'
import {render,screen,fireEvent,cleanup,renderHook,act} from '@testing-library/react'
import {FormProposalProvider,FormProposalField,FormProposalActions,formValue} from './FormProposal'
import {CreationFieldsProvider} from '../../collections/CreationFieldsContext'
import {useCreationField} from '../../collections/useCreationField'
afterEach(cleanup)
it('does not label an unset optional field as a proposed change',()=>{
 const {container}=render(<FormProposalProvider baseline={{}} active><FormProposalField path="gc.areaReject" value={null}><input aria-label="Global threshold" defaultValue="1.666667"/></FormProposalField></FormProposalProvider>)
 expect(container.querySelector('[data-proposed-field]')).toBeNull()
 expect(screen.queryByText('Proposed · not saved')).toBeNull()
})
it('decorates the native control with readable differences and one batch accept',()=>{
 const accept=vi.fn(),reject=vi.fn()
 render(<FormProposalProvider baseline={{'settings.parameters':{width:12}}} active>
  <FormProposalField path="settings.parameters.width" value={18}><label>Peak width (s)<input defaultValue="18"/></label></FormProposalField>
  <FormProposalActions label="Accept assignments and save" busy={false} canAccept onAccept={accept} onReject={reject}/>
 </FormProposalProvider>)
 expect(screen.getByRole('textbox',{name:'Peak width (s)'})).toHaveValue('18')
 expect(screen.getByText('Proposed · not saved')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Accept assignments and save'}));expect(accept).toHaveBeenCalledTimes(1)
 fireEvent.click(screen.getByRole('button',{name:'Reject changes'}));expect(reject).toHaveBeenCalledTimes(1)
 expect(formValue({'settings.parameters':{width:12}},'settings.parameters.width')).toBe(12)
})
it('restores fields absent from a dirty baseline after a rejected projection',async()=>{
 const change=vi.fn().mockResolvedValue(undefined)
 let values:Record<string,unknown>={'gc.draftNames':{1:{label:'Proposed name'}}}
 const {result,rerender}=renderHook(()=>useCreationField('gc','draftNames',{}),{wrapper:({children})=><CreationFieldsProvider values={values} change={change}>{children}</CreationFieldsProvider>})
 expect(result.current[0]).toEqual({1:{label:'Proposed name'}})
 await act(async()=>{values={};rerender()})
 expect(result.current[0]).toEqual({});expect(change).not.toHaveBeenCalled()
})
