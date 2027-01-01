import {fireEvent,render,waitFor} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
const f=vi.hoisted(()=>({slots:[] as Array<{path:string;readOnly?:boolean}>}))
vi.mock('../../shared/api/client',()=>({apiClient:{getSchemas:vi.fn().mockResolvedValue([{path:'schema/lab/vendor-product.schema.yaml',id:'https://computable-lab.com/schema/computable-lab/vendor-product.schema.yaml',title:'Vendor product'}]),getSchema:vi.fn().mockResolvedValue({schema:{properties:{id:{type:'string'},name:{type:'string'},vendor:{type:'string'}}}}),getEditorDraftProjection:vi.fn().mockResolvedValue({blocks:[{id:'identity',kind:'section',slotIds:['id','name','vendor','evidence']}],slots:['id','name','vendor','field_evidence'].map(path=>({id:path,path:'$.'+path,label:path,widget:'text',readOnly:true}))})}}))
vi.mock('../../editor/taptab',()=>({ProjectionTapTabEditor:(props:{slots:typeof f.slots})=>{f.slots=props.slots;return <div/>},serializeDocument:vi.fn(),stripSystemProvenance:vi.fn()}))
import {RecordCreatePanel} from './RecordCreatePanel'
it('makes only the declared native creation fields editable while retaining evidence and identity boundaries',async()=>{
 render(<RecordCreatePanel nodeType="vendor-product" nativeRecordId="VPR-native" nativeEditablePaths={['$.name','$.vendor']} onCreated={()=>{}} onSave={async()=>{}}/>)
 await waitFor(()=>expect(f.slots.find(slot=>slot.path==='$.vendor')?.readOnly).toBe(false))
 expect(f.slots.find(slot=>slot.path==='$.name')?.readOnly).toBe(false)
 expect(f.slots.find(slot=>slot.path==='$.id')?.readOnly).toBe(true)
 expect(f.slots.find(slot=>slot.path==='$.field_evidence')?.readOnly).toBe(true)
})

it('requires explicit confirmation on manual equipment creation', async () => {
  const {apiClient} = await import('../../shared/api/client')
  vi.mocked(apiClient.getSchemas).mockResolvedValueOnce([{
    path:'schema/lab/equipment.schema.yaml',
    id:'https://computable-lab.com/schema/computable-lab/equipment.schema.yaml',title:'Equipment',
  }] as Awaited<ReturnType<typeof apiClient.getSchemas>>)
  const view = render(<RecordCreatePanel nodeType="equipment" onCreated={()=>{}} />)
  const box = await view.findByRole('checkbox', {name:/physical equipment exists/}) as HTMLInputElement
  expect(box.required).toBe(true)
  expect(box.checkValidity()).toBe(false)
  fireEvent.click(box)
  await waitFor(() => expect(box.checkValidity()).toBe(true))
})
