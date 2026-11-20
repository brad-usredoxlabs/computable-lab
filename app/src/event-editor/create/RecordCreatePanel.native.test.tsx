import {render,waitFor} from '@testing-library/react'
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
