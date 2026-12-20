import {useEffect,useState,StrictMode} from 'react'
import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,render,waitFor} from '@testing-library/react'
import {createLabware} from '../../types/labware'
import {ProtocolSelectionProvider,useProtocolSelection} from './ProtocolSelectionContext'
import {ProtocolPreviewBridge} from './ProtocolPreviewBridge'
import type {ProtocolInspection} from '../../types/protocolInspection'
const mocks=vi.hoisted(()=>({setFocus:vi.fn(),setInspection:vi.fn(),clearInspection:vi.fn(),setPreview:vi.fn(),clearPreview:vi.fn(),state:{} as any}))
vi.mock('../EventEditorContext',()=>({useEventEditor:()=>({state:mocks.state,actions:mocks})}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
it('keeps a pending AI draft untouched while projecting cumulative protocol inspection, including StrictMode remount',async()=>{
 const draft={sourcePrompt:'Unaccepted AI proposal',previewEvents:[{eventId:'pending',event_type:'other',details:{description:'Keep me'}}]}
 mocks.state={placements:[{placementId:'focus-1',labwareId:'plate'}],runId:'RUN-ONE',eventGraphId:'EVG-BASE',events:[],labwares:{plate:{...createLabware('plate_96','Plate'),labwareId:'plate'}},preview:draft}
 const packet:ProtocolInspection={scopeKey:'scope',runId:'RUN-ONE',protocolId:'LPR-ONE',revision:'REV-METHOD',steps:[0,1].map(i=>({stepId:'step-'+i,status:'reviewed',diagnostics:[],graph:{id:'graph-'+i,scopeKey:'scope',stepId:'step-'+i,sourceId:'EVG-'+i,revisionRef:{kind:'record',type:'record-revision',id:'REV-A'},sourceEventIds:['event-'+i],labwareIds:['plate'],events:[{eventId:'scoped-'+i,event_type:'add_material',details:{labwareId:'plate',wells:['A1'],volume:{value:10,unit:'uL'}}}],labwares:[]}}))}
 function Seed(){const selected=useProtocolSelection(),[done,setDone]=useState(false);useEffect(()=>{if(done||!selected)return;selected.setProtocol({recordId:'LPR-ONE',scopeKey:'scope'});selected.setSteps([{stepId:'step-0',label:'First',ordinal:1},{stepId:'step-1',label:'Second',ordinal:2}]);selected.setInspection(packet);selected.setFocusedStep({stepId:'step-1',label:'Second'});setDone(true)},[done,selected]);return <ProtocolPreviewBridge/>}
 const page=render(<StrictMode><ProtocolSelectionProvider><Seed/></ProtocolSelectionProvider></StrictMode>);
 await waitFor(()=>expect(mocks.setInspection).toHaveBeenCalled());const view=mocks.setInspection.mock.calls.at(-1)![0];expect(view.beforeEvents.map((e:any)=>e.eventId)).toEqual(['scoped-0']);expect(view.afterEvents.map((e:any)=>e.eventId)).toEqual(['scoped-0','scoped-1']);expect(mocks.setFocus).toHaveBeenCalledWith('focus-1');expect(mocks.state.preview).toBe(draft);expect(mocks.setPreview).not.toHaveBeenCalled();expect(mocks.clearPreview).not.toHaveBeenCalled();page.unmount();expect(mocks.clearInspection).toHaveBeenCalledWith('scope');
})
