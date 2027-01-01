import {useCallback} from 'react'
import {useSearchParams} from 'react-router-dom'
import {AppShell} from '../shared/shell'
import {WorkspaceTabStrip} from '../shared/shell/WorkspaceTabStrip'
import {GraphQueryWorkspace} from './GraphQueryWorkspace'
import type {SurfaceContext} from '../shared/context/SurfaceContext'

export function surfaceAiStatus(ctx:SurfaceContext){return `surface=${ctx.surface} — ${ctx.selection.length} selected → ${ctx.prompt}`}
/** Global and splash search enter the same question workflow as contextual Find. */
export function GraphSearchPage(){
 const [parameters,setParameters]=useSearchParams()
 const questionRun=useCallback((question:string)=>setParameters(previous=>{const next=new URLSearchParams(previous);question?next.set('q',question):next.delete('q');return next},{replace:true}),[setParameters])
 return <AppShell brand="Find" topbarTabs={<WorkspaceTabStrip/>} layout="workspace" mainPaneDefaultSize={78} leftPane={<GraphQueryWorkspace initialQuestion={parameters.get('q')??''} onQuestionRun={questionRun}/>}/>
}
