/** Shared navigation browser fixture. HTTP responses are supplied by the test;
 * native compatibility and metadata transactions have separate server tests. */
import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter,useLocation} from 'react-router-dom'
import {AgentTaskProvider,useAgentTask} from '../../src/agent/AgentTaskProvider'
import {GcStandardContinuation} from '../../src/run/gc/GcStandardContinuation'
function Board(){
 const controller=useAgentTask()!,location=useLocation(),action=controller.interaction
 const [value,setValue]=useState(''),pending=useRef<string|null>(null)
 const inspect=new URLSearchParams(location.search).has('agentInspect')
 useEffect(()=>{pending.current=null;setValue(String((action?.workingValues.fields as {note?:string})?.note??''))},[action?.actionId])
 useEffect(()=>controller.registerWorkingFlush(async()=>{if(pending.current!==null){await controller.update({fields:{note:pending.current}});pending.current=null}}),[controller.registerWorkingFlush,controller.update])
 return <main style={{maxWidth:720,padding:16,margin:'auto',overflowWrap:'anywhere'}}>
  <h1>{inspect?'Saved input inspection':action?.actionId==='consumer'?'Receiving component':'Producer component'}</h1>
  <p>Shared controls and buffered form edits. Scientific operations are covered separately by native-owner tests.</p>
  {inspect?<p>Saved reference REV-selected; current editing owner retained.</p>:<label>Working note<textarea aria-label="Working note" value={value} style={{display:'block',width:'100%',boxSizing:'border-box',minHeight:80}} onChange={event=>{controller.beginEdit();pending.current=event.target.value;setValue(event.target.value)}}/></label>}
  {new URLSearchParams(location.search).has('gc')&&action?.actionId==='producer'&&<GcStandardContinuation/>}
  <div ref={controller.setNoticeContainer}/>
  <output data-testid="owner">{action?.actionId}</output>
 </main>
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><AgentTaskProvider><Board/></AgentTaskProvider></BrowserRouter>)
