import {useEffect,useRef} from 'react'
import {useOptionalOpenTabs} from '../shared/shell/OpenTabsContext'
import {useProtocolSelection} from '../event-editor/protocol/ProtocolSelectionContext'
import type {ProtocolInspectionCursor} from '../types/protocolInspection'
const cursorKey = (cursor: ProtocolInspectionCursor | null | undefined) => JSON.stringify(cursor
 ? [cursor.scopeKey, cursor.protocolId, cursor.revision, cursor.stepId, cursor.boundary]
 : null)
/** The ordinary per-user session owns view state. Scientific records and
 * the controller's native save/Apply receipts are untouched. */
export function ProtocolInspectionSession({runId}:{runId:string}){
 const tabs=useOptionalOpenTabs(),selection=useProtocolSelection(),packet=selection?.inspection
 const entry=tabs?.state.tabs.find(entry=>entry.tab.kind==='run'&&entry.tab.runId===runId)
 const saved=entry?.tab.kind==='run'?entry.tab.protocolInspection:undefined
 const local:ProtocolInspectionCursor|null=packet&&selection?.focusStepId?{scopeKey:packet.scopeKey,protocolId:packet.protocolId,revision:packet.revision,stepId:selection.focusStepId,boundary:selection.boundary}:null
 const savedKey=cursorKey(saved),localKey=cursorKey(local),last=useRef<{scope:string;saved:string;local:string}|null>(null)
 useEffect(()=>{
  if(!packet){last.current=null;return}
  if(!tabs||!entry||!packet||!selection)return
  const prior=last.current,changedScope=prior?.scope!==packet.scopeKey
  if(changedScope||prior?.saved!==savedKey){
   if(saved){
    if(saved.scopeKey!==packet.scopeKey||saved.protocolId!==packet.protocolId||saved.revision!==packet.revision||!selection.steps.some(step=>step.stepId===saved.stepId)){
     selection.setFocusedStep(null);selection.setInspectionNotice('The saved cursor belongs to an earlier method or bindings. Select a step to inspect the current revision.')
     last.current={scope:packet.scopeKey,saved:savedKey,local:'null'};return
    }
    selection.setBoundary(saved.boundary);selection.setFocusedStep(selection.steps.find(step=>step.stepId===saved.stepId)!);last.current={scope:packet.scopeKey,saved:savedKey,local:savedKey};return
   }
   if(!changedScope){selection.setFocusedStep(null);last.current={scope:packet.scopeKey,saved:savedKey,local:'null'};return}
   last.current={scope:packet.scopeKey,saved:savedKey,local:localKey}
   if(local)tabs.setProtocolInspection(entry.tab.id,local)
   return
  }
  if(prior.local!==localKey){last.current={scope:packet.scopeKey,saved:localKey,local:localKey};tabs.setProtocolInspection(entry.tab.id,local)}
 },[packet?.scopeKey,savedKey,localKey,entry?.tab.id,selection?.steps])
 return null
}
