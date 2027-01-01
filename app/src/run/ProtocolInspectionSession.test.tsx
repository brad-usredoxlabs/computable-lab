import {useEffect,useState} from 'react'
import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,render,screen,fireEvent,waitFor} from '@testing-library/react'
import {ProtocolInspectionSession} from './ProtocolInspectionSession'
import {ProtocolSelectionProvider,useProtocolSelection} from '../event-editor/protocol/ProtocolSelectionContext'
import type {ProtocolInspectionCursor} from '../types/protocolInspection'
const fixtures=vi.hoisted(()=>({saved:null as ProtocolInspectionCursor|null,set:vi.fn()}))
vi.mock('../shared/shell/OpenTabsContext',()=>({useOptionalOpenTabs:()=>({state:{tabs:[{tab:{id:'run:RUN',kind:'run',runId:'RUN',...(fixtures.saved?{protocolInspection:fixtures.saved}:{})}}]},setProtocolInspection:fixtures.set})}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
function Seed(){const selection=useProtocolSelection(),[done,setDone]=useState(false);useEffect(()=>{if(done||!selection)return;selection.setProtocol({recordId:'LPR',scopeKey:'scope'});selection.setSteps([{stepId:'first',label:'First',ordinal:1},{stepId:'second',label:'Second',ordinal:2}]);selection.setInspection({runId:'RUN',protocolId:'LPR',revision:'REV-A',scopeKey:'scope',steps:[]});setDone(true)},[done,selection]);return <><p data-testid="cursor">{selection?.focusStepId} {selection?.boundary}</p><p>{selection?.inspectionNotice}</p><button onClick={()=>selection?.setFocusedStep({stepId:'first',label:'First'})}>Choose first</button><ProtocolInspectionSession runId="RUN"/></>}
it('restores metadata cursor/boundary and persists explicit movement through the existing session',async()=>{
 fixtures.saved={protocolId:'LPR',revision:'REV-A',scopeKey:'scope',stepId:'second',boundary:'before'}
 render(<ProtocolSelectionProvider><Seed/></ProtocolSelectionProvider>);await waitFor(()=>expect(screen.getByTestId('cursor').textContent).toBe('second before'));expect(fixtures.set).not.toHaveBeenCalled();fireEvent.click(screen.getByText('Choose first'));await waitFor(()=>expect(fixtures.set).toHaveBeenCalledWith('run:RUN',expect.objectContaining({stepId:'first',boundary:'before',scopeKey:'scope'})))
})
it('does not carry a cursor to a changed method or run binding scope',async()=>{
 fixtures.saved={protocolId:'LPR',revision:'REV-OLD',scopeKey:'previous-scope',stepId:'first',boundary:'after'}
 render(<ProtocolSelectionProvider><Seed/></ProtocolSelectionProvider>);await screen.findByText(/saved cursor belongs to an earlier method/);expect(screen.getByTestId('cursor').textContent).toBe(' after');expect(fixtures.set).not.toHaveBeenCalled()
})
