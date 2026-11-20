import {useState} from 'react'
import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {readFileSync} from 'node:fs'
import {parse} from 'yaml'
import {LocalMethodFields} from './LocalMethodFields'
import type {LocalMethodReview} from '../types/protocolWorkbench'
const api=vi.hoisted(()=>({getSchema:vi.fn(),searchMaterials:vi.fn()}))
vi.mock('../shared/api/client',()=>({apiClient:api}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
it('retains multiple saved material choices with exact quantity and explicit compatibility assumptions',async()=>{
 api.getSchema.mockImplementation(async(id:string)=>({schema:parse(readFileSync(new URL('../../../schema/'+(id.includes('local-method-review')?'workflow/local-method-review':'core/datatypes/quantity')+'.schema.yaml',import.meta.url),'utf8'))}))
 api.searchMaterials.mockResolvedValue({items:[{recordId:'MAT-INHOUSE',kind:'material',title:'In-house binding buffer'},{recordId:'STK-bottle',kind:'material-instance',title:'Physical bottle'}]})
 const changed=vi.fn()
 function Form(){const[value,setValue]=useState<LocalMethodReview>({rationale:'',substitutions:[]});return <LocalMethodFields value={value} roles={[{id:'binding-buffer',label:'Source binding buffer'}]} onChange={next=>{setValue(next);changed(next)}} />}
 render(<Form />)
 fireEvent.change(screen.getByLabelText('Reason for the local changes'),{target:{value:'Use our reviewed formulation'}})
 fireEvent.change(screen.getByLabelText('Find a saved formulation or material'),{target:{value:'binding buffer'}});fireEvent.click(screen.getByRole('button',{name:'Search local materials'}))
 fireEvent.click(await screen.findByRole('button',{name:'Use In-house binding buffer'}));expect(screen.queryByText('Use Physical bottle')).toBeNull()
 fireEvent.change(screen.getByLabelText('Reason for substitution'),{target:{value:'Our preparation is available'}})
 fireEvent.change(screen.getByLabelText('Exact quantity (optional)'),{target:{value:'10'}})
 fireEvent.change(screen.getByLabelText('Quantity dimension'),{target:{value:'volume'}})
 await waitFor(()=>expect(screen.getByRole('option',{name:/^mL$/})).toBeTruthy())
 fireEvent.change(screen.getByLabelText('Quantity unit'),{target:{value:'mL'}})
 fireEvent.change(screen.getByLabelText('Composition and compatibility assumptions'),{target:{value:'Binding chemistry remains to be reviewed.'}})
 expect(changed.mock.calls.at(-1)?.[0]).toMatchObject({rationale:'Use our reviewed formulation',substitutions:[{role:'binding-buffer',material_ref:{id:'MAT-INHOUSE'},quantity:{value:10,unit:'mL',dimension:'volume'},compatibility:{status:'unresolved',assumptions:['Binding chemistry remains to be reviewed.']}}]})
 expect(screen.getByText('In-house binding buffer')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Search local materials'}));fireEvent.click(await screen.findByRole('button',{name:'Use In-house binding buffer'}));expect(screen.getAllByLabelText('Reason for substitution')).toHaveLength(2)
})
