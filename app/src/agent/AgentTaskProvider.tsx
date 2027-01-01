import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {ChatNotice} from './ChatNotice'
import {ComponentNavigation} from './ComponentNavigation'
import {useLocation,useNavigate} from 'react-router-dom'
import {v4 as uuidv4} from 'uuid'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import type {AgentTaskView,TaskAction,TaskInteraction,TaskReview,TaskTurn,ComponentSource,ComponentContext,WorkingAnalysisView} from '../types/agentTask'
import type {JourneyCheckpointRef} from '../types/ai'
import {useOptionalOpenTabs} from '../shared/shell/OpenTabsContext'
import {sessionDocumentToState} from '../shared/session/sessionYaml'
import {stableTabId} from '../shared/session/tabId'
import {getCurrentUserId} from '../shared/api/base'
import {createTaskViewCache, type TaskViewCache} from '../shared/shell/viewRetention/viewRetention'
import type {NativeDraftTransport} from '../shared/ai/useWorkstateProposalFlow'

interface TaskController {
  openGcAnalysis:(runId:string,fromActionId?:string)=>Promise<AgentTaskView>
  openGcReview:(runId:string)=>Promise<AgentTaskView>
  performOperation:(intent:Record<string,unknown>,requestId:string)=>Promise<WorkingAnalysisView>
  freezeAnalysis:(intent:Record<string,unknown>,requestId:string)=>Promise<import("../../../server/src/analysis/GcDecisionTypes").GcDecisionView>
  workingAnalysis:()=>Promise<WorkingAnalysisView|null>
  continueComponent:(context:ComponentContext,transitionId:string)=>Promise<void>
  inspectComponent:(source:ComponentSource)=>Promise<void>
  resumeComponent:(source:ComponentSource)=>Promise<void>
  returnToCurrent:()=>Promise<void>
  view:AgentTaskView|null;loading:boolean;error:string;chatPending:boolean
  interaction:(TaskInteraction&Pick<TaskAction,'workingValues'|'review'|'status'|'boundInputs'>)|undefined
  connect:(binding:AgentTaskView['state']['binding'],preservePage?:boolean)=>Promise<void>
  observe:(view:AgentTaskView)=>void
  owner:()=>Promise<{conversationId:string;taskId:string}|undefined>
  native:<T>(work:(scope:{conversationId:string;taskId:string;actionId:string;expectedActionRevision:number})=>Promise<T>)=>Promise<T>
  detach:()=>void
  launch:(href:string)=>Promise<void>
  refresh:()=>Promise<AgentTaskView|null>
  update:(patch:Record<string,unknown>|((values:Record<string,unknown>)=>Record<string,unknown>),review?:TaskReview)=>Promise<void>
  select:(recordId:string)=>Promise<void>
  saveReview:(review:TaskReview)=>Promise<void>
  saveInput:(input:Record<string,unknown>)=>Promise<void>
  reportError:(message:string)=>void
  setNoticeContainer:(container:HTMLDivElement|null)=>void
  beginEdit:()=>void
  registerWorkingFlush:(flush:()=>Promise<void>)=>()=>void
  flushWorkingEdits:()=>Promise<void>
  prepareTurn:(binding:AgentTaskView['state']['binding'],purpose?:TaskTurn['purpose'])=>Promise<TaskTurn|undefined>
  updatePlan:(taskId:string,revision:number,command:import('../types/agentTask').PlanCommand,titles?:string[])=>Promise<void>
  compose:(operation:'start'|'compile'|'reject'|'defer',instruction?:string)=>Promise<void>
  draftTransport:NativeDraftTransport
  dependency:(bindingId:string,query:string,slotId?:string)=>Promise<void>
  launchCreation:(adapterId:string,creationIndex:number)=>Promise<void>
  defer:()=>void
}
const Context=createContext<TaskController|null>(null)
export const useAgentTask=()=>useContext(Context)
const taskOf=(view:AgentTaskView)=>view.state.tasks.find(task=>task.taskId===view.state.activeTaskId)
const ownerIdentity=(view:AgentTaskView|null)=>view&&[view.state.conversationId,view.state.activeTaskId,taskOf(view)?.currentActionId].join(':')
const hasPendingChat=(task:ReturnType<typeof taskOf>)=>(task?.turns?.at(-1)??task?.chatTurn)?.phase==='compiling'
const hasContinuation=(view:AgentTaskView)=>{const task=taskOf(view);return Boolean(task&&!task.currentActionId&&(view.projection.delivery?.mode==='preview'||task.actions.some(action=>action.continuation)))}
// A passive response can finish a bookmarked detour. A URL identifying only
// the conversation is also used while the scientist browses other pages.
function followsSavedReturn(location:{pathname:string;search:string}, view:AgentTaskView, previous:AgentTaskView|null) {
  const params=new URLSearchParams(location.search)
  if(params.has('agentInspect'))return false
  if(location.pathname===new URL(view.projection.originRoute,window.location.origin).pathname)return true
  if(params.get('agentTask')!==view.projection.taskId)return false
  if(params.has('agentAction'))return true
  // Older bookmarks only identified the task. Follow a transition when
  // the prior controller view confirms this is still its interaction page.
  return previous?.state.conversationId===view.state.conversationId &&
    previous.projection.taskId===view.projection.taskId && !!taskOf(previous)?.currentActionId &&
    location.pathname===new URL(previous.projection.route,window.location.origin).pathname
}

// Passive refreshes must keep a bookmarked analysis on its requested owner.
function inspectingGcBookmark(route: {pathname:string;search:string}, next:AgentTaskView) {
  if (!/^\/runs\/[^/]+\/analysis\/?$/.test(route.pathname)) return false
  const params=new URLSearchParams(route.search)
  if (params.get('agentConversation')!==next.state.conversationId) return false
  if (params.has('agentInspect')) return true
  const requestedTask=params.get('agentTask'),requestedAction=params.get('agentAction')
  const active=next.state.tasks.find(t=>t.taskId===next.state.activeTaskId)
  return !!((requestedTask&&requestedTask!==active?.taskId)||(requestedAction&&requestedAction!==active?.currentActionId))
}
/** The conversation controller alone projects task transitions. Surfaces send
 * observations and review edits; their save callbacks never choose a route. */
export function AgentTaskProvider({children,chatBinding}:{children:ReactNode;chatBinding?:AgentTaskView['state']['binding']}){
  const location=useLocation(),navigate=useNavigate(),route=useRef(location);route.current=location
  const [view,setView]=useState<AgentTaskView|null>(null),current=useRef(view)
  // Warm-return cache, scoped to this provider instance: a warm tab return
  // adopts the last view for the conversation synchronously while the GET
  // below revalidates. Instance-scoped so user switches (full reload) and
  // test providers never inherit another session's cached views.
  const [viewCache]=useState<TaskViewCache<AgentTaskView>>(()=>createTaskViewCache<AgentTaskView>({maxEntries:8}))
  const [loading,setLoading]=useState(false)
  const [{message:error,dismissed:errorDismissed},setFailure]=useState({message:'',dismissed:false})
  const setError=useCallback((message:string)=>setFailure(previous=>previous.message===message?previous:{message,dismissed:false}),[])
  const [noticeContainer,setNoticeContainer]=useState<HTMLDivElement|null>(null)
  const observed=useRef(0)
  const workingFlushes=useRef(new Set<()=>Promise<void>>())
  const registerWorkingFlush=useCallback((flush:()=>Promise<void>)=>{workingFlushes.current.add(flush);return()=>{workingFlushes.current.delete(flush)}},[])
  const flushWorkingEdits=useCallback(async()=>{for(const flush of [...workingFlushes.current])await flush()},[])
  const refreshFlight=useRef<{conversationId:string;promise:Promise<AgentTaskView|null>}|null>(null)
  const writes=useRef<Promise<unknown>>(Promise.resolve()),pendingWrites=useRef(0)
  const editBase=useRef<{revision:number;actionRevision:number;generation:number}|null>(null),editGeneration=useRef(0)
  // An independently selected chat attaches by thread. Its transcript and
  // ordinary replies must never replace the bookmarked analysis controller.
  const live=useRef(true)
  useLayoutEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  const chatThread = chatBinding?.threadId
  const acceptsBinding = useCallback((binding: AgentTaskView['state']['binding']) => !chatBinding ||
    (binding.threadId === chatBinding.threadId && binding.scope === chatBinding.scope && binding.endpoint === chatBinding.endpoint),
    [chatBinding?.threadId, chatBinding?.scope, chatBinding?.endpoint])
  const id=chatThread ? view?.state.conversationId : new URLSearchParams(location.search).get('agentConversation')
  const conversationId=useCallback(()=>chatThread ? current.current?.state.conversationId : new URLSearchParams(route.current.search).get('agentConversation'),[chatThread])
  const tabs=useOptionalOpenTabs(),tabsRef=useRef(tabs);tabsRef.current=tabs
  const projectedWorkspaces=useRef(new Set<string>())
  const adopt=useCallback((next:AgentTaskView,project=false,mode:'attach'|'restore'|'refresh'|'command'='command')=>{
    if(!live.current || !acceptsBinding(next.state.binding))return
    if(current.current?.state.conversationId===next.state.conversationId&&current.current.state.revision>next.state.revision)return
    // Warm-return cache: remember the adopted view so a tab return can paint
    // synchronously while the next GET revalidates (identity-scoped, bounded).
    viewCache.put(getCurrentUserId()??'',next.state.conversationId,next)
    const previous=current.current
    const changed=previous?.state.conversationId!==next.state.conversationId||previous.state.revision!==next.state.revision||
      previous.projection.route!==next.projection.route
    // Library hosts the paper action at a pinned edition. Re-projecting the
    // legacy task URL here would drop the edition on attach or draft renewal.
    const query = new URLSearchParams(route.current.search)
    const paper = taskOf(next)
    const libraryReview = mode === 'refresh' && route.current.pathname === '/library' &&
      query.get('view') === 'claims' && query.get('paper') && query.get('paperVersion') &&
      paper?.actions.some(a => a.actionId === paper.currentActionId && a.adapterId === 'paper-intake')
    const keepBookmark=libraryReview || mode!=='command' && inspectingGcBookmark(route.current,next) &&
      (mode==='restore' || !previous || previous.state.conversationId!==next.state.conversationId || inspectingGcBookmark(route.current,previous))
    if(changed){current.current=next;setView(next)}
    const workspace=next.projection.workspaceProjection,open=tabsRef.current
    if(mode!=='attach'&&(!chatThread||project)&&!keepBookmark&&workspace&&open&&next.state.activeTaskId&&!new URLSearchParams(route.current.search).has('agentInspect')&&!projectedWorkspaces.current.has(workspace.key)){
      const restored=sessionDocumentToState(workspace.sessionDocument,stableTabId)
      // Enrich only new tabs; retain local inputs and history in existing tabs.
      for(const entry of restored.tabs)if(!open.state.tabs.some(t=>stableTabId(t.tab)===stableTabId(entry.tab))){open.openTab(entry.tab,false);open.setConversation(entry.tab.id,next.state.binding);open.setRightPaneMode(entry.tab.id,entry.activeRightPaneMode)}
      const active=restored.tabs.find(t=>t.tab.id===restored.activeTabId),existing=active&&open.state.tabs.find(t=>stableTabId(t.tab)===stableTabId(active.tab))
      if(active)open.activateTab(existing?.tab.id??active.tab.id)
      projectedWorkspaces.current.add(workspace.key)
    }
    if(project&&!keepBookmark){const target=new URL(next.projection.route,window.location.origin),params=new URLSearchParams(route.current.search);if(route.current.pathname!==target.pathname||params.get('agentConversation')!==next.state.conversationId||params.get('agentTask')!==next.projection.taskId||params.get('agentAction')!==target.searchParams.get('agentAction')||(changed&&target.searchParams.has('protocol')&&params.get('protocol')!==target.searchParams.get('protocol')))navigate(next.projection.route,{replace:route.current.pathname===target.pathname})}
  },[navigate,chatThread,acceptsBinding])
  const observe=useCallback((next:AgentTaskView)=>{
    if(current.current?.state.conversationId===next.state.conversationId&&current.current.state.revision>next.state.revision)return
    const ownerChanged=ownerIdentity(current.current)!==ownerIdentity(next)
    if(ownerChanged){observed.current++;editBase.current=null}
    // Chat hydration may deliver a newer frame for the same active owner while
    // its saved inputs are being inspected. Keep that read-only view open.
    const onOrigin = new URL(next.projection.originRoute,window.location.origin).pathname===route.current.pathname
    const opensWorkspace = (!chatThread && onOrigin) || (ownerChanged && !!taskOf(next)?.currentActionId) || !!next.projection.workspaceProjection
    setError('');setLoading(false)
    adopt(next, opensWorkspace && !new URLSearchParams(route.current.search).has('agentInspect'), 'refresh')
  },[adopt,chatThread])
  const connect=useCallback(async(binding:AgentTaskView['state']['binding'],preservePage=false)=>{
    // The old editor can request a restore while the new tab is mounting.
    // Check the live tab both before dispatch and when the response lands.
    const generation = observed.current
    const canAttach = () => {
      if (!live.current || generation !== observed.current || current.current || !acceptsBinding(binding)) return false
      if (chatThread) return true
      if (new URLSearchParams(route.current.search).has('agentConversation')) return false
      const strip = tabsRef.current?.state
      const selected = strip?.tabs.find(entry => entry.tab.id === strip.activeTabId)?.conversation
      return !selected || (selected.threadId === binding.threadId &&
        selected.endpoint === binding.endpoint && selected.scope === binding.scope)
    }
    if (!canAttach()) return
    let next
    try {
      next = await agentTaskApi.attach(binding)
    } catch (cause) {
      if (canAttach()) throw cause
      return
    }
    if (!canAttach()) return
    if(next.view && (next.view.state.binding.threadId!==binding.threadId || next.view.state.binding.endpoint!==binding.endpoint ||
      next.view.state.binding.scope!==binding.scope))throw new Error('The restored task belongs to a different conversation.')
    if(next.view)adopt(next.view,!chatThread && !preservePage,preservePage?'attach':'command')
  },[adopt,chatThread,acceptsBinding])
  const detach=useCallback(()=>{
    observed.current++;editBase.current=null;current.current=null;setView(null);setError('');setLoading(false)
    if(chatThread)return
    const params=new URLSearchParams(route.current.search);params.delete('agentConversation');params.delete('agentTask');params.delete('agentAction')
    navigate(route.current.pathname+(params.size?'?'+params:'')+route.current.hash,{replace:true})
  },[navigate,chatThread])
  const launch=useCallback(async(href:string)=>{
    const generation=++observed.current
    setLoading(true);setError('')
    try{
      const params=new URL(href,window.location.origin).searchParams
      const checkpoint=JSON.parse(params.get('pendingCheckpoint')??'null') as JourneyCheckpointRef|null
      if(!checkpoint)throw new Error('Reopen this question in the conversation to recover its original request. A material cannot be returned without its task.')
      const next=await agentTaskApi.start({checkpoint,requestId:params.get('clarificationRequest')??'',doorId:params.get('door')??''},params.get('taskAdapter')??'material-acquisition')
      if(generation===observed.current)adopt(next,true)
    }catch(cause){if(generation===observed.current)setError((cause as Error).message);throw cause}finally{if(generation===observed.current)setLoading(false)}
  },[adopt])
  useEffect(()=>{
    if(chatThread)return
    const params=new URLSearchParams(location.search)
    if(params.has('taskAdapter')&&!id){void launch(location.pathname+location.search).catch(()=>{});return}
    if(!id){current.current=null;setView(null);return}
    let active=true;setLoading(true);setError('')
    // Warm return: adopt the cached conversation view synchronously so the
    // surface paints its retained snapshot before the revalidation lands.
    // The GET below still runs and adopts the fresh revision when it arrives.
    const cached=viewCache.get(getCurrentUserId()??'',id)
    if(cached&&current.current?.state.conversationId!==id)adopt(cached,false,'restore')
    agentTaskApi.get(id).then(next=>{if(active&&next.state.conversationId===id){const action=new URLSearchParams(route.current.search).get('agentAction');adopt(next,followsSavedReturn(route.current,next,current.current)&&(!next.state.activeTaskId||hasContinuation(next)||Boolean(action&&action!==taskOf(next)?.currentActionId)),'restore')}}).catch(cause=>{if(active)setError((cause as Error).message)}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
    // A route change in one task retains the same state and binding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[id,launch,chatThread])
  const refresh=useCallback(async()=>{
    const conversation=conversationId()
    if(!conversation||pendingWrites.current||editBase.current)return current.current
    if(refreshFlight.current?.conversationId===conversation)return refreshFlight.current.promise
    const generation=observed.current
    const promise=(async()=>{
      const next=await agentTaskApi.get(conversation)
      if(generation!==observed.current||conversationId()!==conversation||next.state.conversationId!==conversation)return current.current
      // A completed chat transition may arrive only through polling after its
      // stream disconnects. Older bookmarks have no agentAction to compare.
      const ownerChanged=Boolean(current.current&&ownerIdentity(current.current)!==ownerIdentity(next))
      const task=taskOf(next),params=new URLSearchParams(route.current.search),action=params.get('agentAction')
      const project = chatThread ? ownerChanged && !!task?.currentActionId :
        ownerChanged || !next.state.activeTaskId || hasContinuation(next) || Boolean(action && action!==task?.currentActionId)
      setError('')
      adopt(next, project && (chatThread ? !params.has('agentInspect') : followsSavedReturn(route.current,next,current.current)), 'refresh')
      // Polling may predate a native compile adopted while the read was in flight.
      // Mutations use the newest adopted revision, never that stale reply.
      return current.current
    })()
    refreshFlight.current={conversationId:conversation,promise}
    try{return await promise}finally{if(refreshFlight.current?.promise===promise)refreshFlight.current=null}
  },[adopt,conversationId,chatThread])
  useEffect(()=>{
    if(!id)return
    const check=()=>{if(document.visibilityState!=='hidden')void refresh().catch(cause=>setError((cause as Error).message))}
    const timer=window.setInterval(check,2000)
    window.addEventListener('focus',check);window.addEventListener('pageshow',check)
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',check);window.removeEventListener('pageshow',check)}
  },[id,refresh])
  const advanced=useRef('')
  useEffect(()=>{
    if(!id||chatThread||!view||loading||error||inspectingGcBookmark(route.current,view))return
    const task=taskOf(view),action=task?.actions.find(action=>action.actionId===task.currentActionId)
    if(!task||!action||!(action.status==='saving'||action.status==='result-ready'||action.review))return
    const key=view.state.conversationId+':'+view.state.revision
    if(advanced.current===key)return;advanced.current=key
    let active=true
    agentTaskApi.advance(view.state.conversationId,task.taskId).then(next=>{if(active)adopt(next,followsSavedReturn(route.current,next,current.current)&&(hasContinuation(next)||taskOf(next)?.currentActionId!==action.actionId))}).catch(cause=>{if(active)setError((cause as Error).message)})
    return()=>{active=false}
  },[view,loading,error,adopt,chatThread])
  const update=useCallback(async(patch:Record<string,unknown>|((values:Record<string,unknown>)=>Record<string,unknown>),review?:TaskReview)=>{
    pendingWrites.current++
    const generation=editGeneration.current
    const ownership=observed.current
    const operation=writes.current.catch(()=>{}).then(async()=>{
      const state=current.current,task=state&&taskOf(state),action=task?.actions.find(action=>action.actionId===task.currentActionId)
      if(!state||!task||!action)throw new Error('The material interaction is no longer active.')
      const reference=review?{draftId:review.draftId,revision:review.revision,reviewHash:review.reviewHash}:undefined
      const workingValues={...action.workingValues,...(typeof patch==='function'?patch(action.workingValues):patch),...(reference?{nativeReview:reference,saveError:null}:{})}
      const next=await agentTaskApi.update(state.state.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:editBase.current?.revision??state.state.revision,expectedActionRevision:editBase.current?.actionRevision??action.revision??0,workingValues,...(reference?{review:reference}:{})})
      if(ownership!==observed.current)return
      adopt(next)
      if(editGeneration.current===generation)editBase.current=null
      else if(editBase.current){editBase.current.revision=next.state.revision;editBase.current.actionRevision=taskOf(next)?.actions.find(item=>item.actionId===action.actionId)?.revision??0}
    })
    writes.current=operation
    try{await operation;if(ownership===observed.current)setError('')}catch(cause){if(ownership===observed.current)setError((cause as Error).message);throw cause}finally{pendingWrites.current--}
  },[adopt])
  const prepareTurn=useCallback(async(binding:AgentTaskView['state']['binding'],purpose?:TaskTurn['purpose'])=>{
    await flushWorkingEdits()
    let pending:Promise<unknown>
    do{pending=writes.current;await pending}while(pending!==writes.current)
    const state=current.current,task=state&&(taskOf(state)??(state.projection.componentSourceActionId?state.state.tasks.find(t=>t.taskId===state.projection.taskId):undefined))
    if(!state||!task||state.state.binding.endpoint!==binding.endpoint||state.state.binding.threadId!==binding.threadId||state.state.binding.scope!==binding.scope)return undefined
    if(purpose==='new-task'&&!state.state.activeTaskId)return undefined
    const actionId=task.currentActionId??(purpose!=='new-task'?state.projection.componentSourceActionId:undefined)
    return {conversationId:state.state.conversationId,taskId:task.taskId,expectedRevision:state.state.revision,purpose:purpose??state.projection.turnPurpose??(task.currentActionId?'continue':'revise'),...(actionId?{actionId}:{})}
  },[flushWorkingEdits])
  const componentCommand=useCallback(async(work:(state:AgentTaskView)=>Promise<AgentTaskView|string>)=>{
    setLoading(true);setError('')
    try{
      await flushWorkingEdits()
      let pending:Promise<unknown>
      do{pending=writes.current;await pending}while(pending!==writes.current)
      const state=current.current
      if(!state)throw new Error('The original conversation is unavailable.')
      const generation=observed.current,next=await work(state)
      if(generation!==observed.current)return
      if(typeof next==='string')navigate(next)
      else{observed.current++;editBase.current=null;adopt(next,true)}
    }catch(cause){setError((cause as Error).message);throw cause}finally{setLoading(false)}
  },[adopt,flushWorkingEdits,navigate])
  const continueComponent=useCallback((context:ComponentContext,transitionId:string)=>componentCommand(async state=>{
    const destination=context.lifecycle.destinations.find(d=>d.id===transitionId)
    if(!destination||!context.lifecycle.contractHash)throw new Error('Read the current saved inputs before continuing.')
    return agentTaskApi.transition(state.state.conversationId,{taskId:context.source.taskId,sourceActionId:context.source.actionId,transitionId,expectedRevision:state.state.revision,commandId:uuidv4(),contractHash:context.lifecycle.contractHash,evidenceHash:destination.evidenceHash,disposition:'keep-working-values'})
  }),[componentCommand])
  const inspectComponent=useCallback((source:ComponentSource)=>componentCommand(async state=>(await agentTaskApi.continuation(state.state.conversationId,source)).inspectionRoute),[componentCommand])
  const resumeComponent=useCallback((source:ComponentSource)=>componentCommand(state=>agentTaskApi.resume(state.state.conversationId,{taskId:source.taskId,actionId:source.actionId,expectedRevision:state.state.revision,commandId:uuidv4(),disposition:'keep-working-values'})),[componentCommand])
  const returnToCurrent=useCallback(()=>componentCommand(async state=>(await agentTaskApi.get(state.state.conversationId)).projection.route),[componentCommand])
  const owner=useCallback(async()=>{await writes.current;const state=current.current,task=state&&taskOf(state);return state&&task?{conversationId:state.state.conversationId,taskId:task.taskId}:undefined},[])
  const native=useCallback(async<T,>(work:(scope:{conversationId:string;taskId:string;actionId:string;expectedActionRevision:number})=>Promise<T>):Promise<T>=>{
    await writes.current
    const state=current.current,task=state&&taskOf(state),action=task?.actions.find(a=>a.actionId===task.currentActionId),generation=observed.current
    if(!state||!task||!action)throw new Error('The original interaction is unavailable.')
    const scope={conversationId:state.state.conversationId,taskId:task.taskId,actionId:action.actionId,expectedActionRevision:action.revision??0}
    try{return await work(scope)}finally{const next=await agentTaskApi.get(scope.conversationId);if(generation===observed.current)adopt(next)}
  },[adopt])
  const openGcAnalysis=useCallback(async(runId:string,fromActionId?:string)=>{
    await flushWorkingEdits();await writes.current
    const state=current.current,editor=state?taskOf(state)?.context.editorContext as Record<string,unknown>|undefined:undefined
    const sameRun=state&&(editor?.runId??state.state.binding.scope)===runId
    const generation=observed.current,active=state&&taskOf(state),action=active?.actions.find(a=>a.actionId===active.currentActionId)
    if(fromActionId&&(!state||action?.adapterId!=='gc-analysis'||action.input.runId!==runId||action.actionId!==fromActionId))throw new Error('The comparison changed. Reopen the current task.')
    const next=fromActionId&&state?await agentTaskApi.openGcAnalysis(runId,state.state.conversationId,fromActionId):await agentTaskApi.openGcAnalysis(runId,sameRun?state.state.conversationId:undefined)
    if(generation!==observed.current)throw new Error('The conversation changed while opening this analysis.')
    observed.current++;editBase.current=null;adopt(next,true);return next
  },[adopt,flushWorkingEdits])
  const openGcReview=useCallback(async(runId:string)=>{
    await flushWorkingEdits();await writes.current
    const state=current.current,editor=state?taskOf(state)?.context.editorContext as Record<string,unknown>|undefined:undefined
    const sameRun=state&&(editor?.runId??state.state.binding.scope)===runId
    const generation=observed.current,next=await agentTaskApi.openGcReview(runId,sameRun?state.state.conversationId:undefined)
    if(generation!==observed.current)throw new Error('The conversation changed while opening this analysis.')
    observed.current++;editBase.current=null;adopt(next,true);return next
  },[adopt,flushWorkingEdits])
  const workingAnalysis=useCallback(async()=>{
    await writes.current
    const state=current.current
    return state?agentTaskApi.workingAnalysis(state.state.conversationId):null
  },[])
  const invokeOperation=useCallback(async(intent:Record<string,unknown>,requestId:string)=>{
    // The caller retains requestId until receipt, including network retries.
    await flushWorkingEdits()
    await writes.current
    const state=current.current,task=state&&taskOf(state),action=task?.actions.find(a=>a.actionId===task.currentActionId)
    if(!state||!task||!action)throw new Error('The working analysis is unavailable.')
    const owner=ownerIdentity(state)
    setError('')
    try{
      const result=await agentTaskApi.performOperation(state.state.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:state.state.revision,requestId,intent})
      if(owner===ownerIdentity(current.current))adopt(result.view)
      return result
    }catch(cause){if(owner===ownerIdentity(current.current))setError((cause as Error).message);throw cause}
  },[adopt,flushWorkingEdits])
  const performOperation=useCallback(async(intent:Record<string,unknown>,requestId:string)=>(await invokeOperation(intent,requestId)).working,[invokeOperation])
  const freezeAnalysis=useCallback(async(intent:Record<string,unknown>,requestId:string)=>{
    const result=await invokeOperation(intent,requestId)
    if(!result.decision)throw new Error('The analysis returned no frozen decision.')
    return result.decision
  },[invokeOperation])
  const perform=useCallback(async(kind:'select'|'save'|'input',value:string|TaskReview|Record<string,unknown>)=>{
    const ownership=observed.current
    await writes.current
    if(ownership!==observed.current)return
    setError('')
    try{
      // Extraction binds its review on the server before returning the document.
      const state=kind!=='select'?await refresh():current.current
      const task=state&&taskOf(state),action=task?.actions.find(action=>action.actionId===task.currentActionId)
      if(state&&task&&kind!=='select'&&!action&&hasContinuation(state)){adopt(state,true);return state}
      if(!state||!task||!action)throw new Error('The original material task is unavailable.')
      const common={taskId:task.taskId,actionId:action.actionId,expectedRevision:state.state.revision}
      const next=kind==='select'?await agentTaskApi.select(state.state.conversationId,{...common,recordId:value as string}):await agentTaskApi.save(state.state.conversationId,{...common,...(kind==='input'?{input:value as Record<string,unknown>}:{review:value as TaskReview})})
      if(ownership===observed.current)adopt(next,true)
      return next
    }catch(cause){if(ownership===observed.current){await refresh().catch(()=>{});setError((cause as Error).message)}throw cause}
  },[adopt,refresh])
  const updatePlan=useCallback<TaskController['updatePlan']>(async(taskId,revision,command,titles)=>{
    await writes.current
    const view=current.current, owner=observed.current
    if(!view || taskOf(view)?.taskId!==taskId || view.state.revision!==revision)throw new Error('The active plan changed.')
    const next=await agentTaskApi.updatePlan(view.state.conversationId,{taskId,expectedRevision:revision,command,...(titles?{titles}:{})})
    if(owner!==observed.current || current.current?.state.activeTaskId!==taskId || next.state.activeTaskId!==taskId)
      throw new Error('The active conversation changed.')
    adopt(next,false)
  },[adopt])
  const compose=useCallback(async(operation:'start'|'compile'|'reject'|'defer',instruction?:string)=>{
    await writes.current
    const state=current.current,task=state&&taskOf(state),plan=task?.composition
    if(!state||!task||(!plan && (operation!=='compile'||!instruction?.trim())))throw new Error('The compiled journey is unavailable.')
    const owner=observed.current
    if(operation==='defer'&&(!instruction||task.currentActionId!==instruction))return
    if(operation!=='defer')setLoading(true)
    setError('')
    try{const next=await agentTaskApi.composition(state.state.conversationId,operation,{taskId:task.taskId,expectedRevision:state.state.revision,commandId:uuidv4(),...(operation==='start'?{reviewHash:plan!.reviewHash}:{}),...(operation==='defer'&&instruction?{actionId:instruction}:instruction?{instruction}:{})});if(owner===observed.current)adopt(next,operation==='start'||operation==='defer')}
    catch(cause){if(owner===observed.current)setError((cause as Error).message);throw cause}
    finally{if(owner===observed.current)setLoading(false)}
  },[adopt])
  const draftTransport=useMemo<NativeDraftTransport>(()=>({
    restore:async()=>{const state=current.current,task=state&&taskOf(state),action=task?.actions.find(a=>a.actionId===task.currentActionId);if(!state||!action?.review)return null;const compiled=await agentTaskApi.nativeReview(state.state.conversationId);return compiled?{adapter:['gc-review','gc-analysis'].includes(action.adapterId??'')?'gc-review':'formulation-preparation',compiled}:null},
    compile:async request=>{let pending:Promise<unknown>;do{pending=writes.current;await pending}while(pending!==writes.current);const state=current.current,task=state&&taskOf(state);if(!state||!task?.currentActionId)throw new Error('The native review is unavailable.');const result=await agentTaskApi.compileReview(state.state.conversationId,{taskId:task.taskId,actionId:task.currentActionId,expectedRevision:state.state.revision,intent:request.intent});adopt(result.view);return result.compiled},
    accept:async review=>{const actionId=current.current&&taskOf(current.current)?.currentActionId;const saved=await perform('save',review);if(!saved)throw new Error('The original task changed before this native save. Reload its current review.');const action=saved.state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId);const accepted=action?.resolvedResult??(action?.workingValues.lastAccepted as {result?:Record<string,unknown>}|undefined)?.result;if(!accepted)throw new Error('The native save returned no accepted receipt. Reload its current review.');return {sessionDocument:null,...accepted}},
    reject:async()=>{const operation=writes.current.catch(()=>{}).then(async()=>{const state=current.current,task=state&&taskOf(state),action=task?.actions.find(a=>a.actionId===task.currentActionId);if(!state||!task||!action)return;if(hasPendingChat(task)&&!['gc-analysis','gc-review'].includes(action.adapterId??''))throw new Error('Wait for the current AI response before rejecting this review.');adopt(await agentTaskApi.rejectReview(state.state.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:state.state.revision,workingValues:action.workingValues}))});writes.current=operation.catch(()=>{});await operation},
  }),[adopt,perform])
  const dependency=useCallback(async(bindingId:string,query:string,slotId='ingredient')=>{await writes.current;const state=current.current,task=state&&taskOf(state);if(!state||!task?.currentActionId)throw new Error('The parent creation is unavailable.');adopt(await agentTaskApi.dependency(state.state.conversationId,{taskId:task.taskId,actionId:task.currentActionId,expectedRevision:state.state.revision,slotId,bindingId,query}),true)},[adopt])
  const launchCreation=useCallback(async(adapterId:string,creationIndex:number)=>{await writes.current;const state=current.current,task=state&&taskOf(state);if(!state||!task)throw new Error('The original record-creation objective is unavailable.');const generation=++observed.current;setLoading(true);try{const next=await agentTaskApi.start({conversationId:state.state.conversationId,taskId:task.taskId,expectedRevision:state.state.revision,creationIndex},adapterId);if(generation===observed.current)adopt(next,true)}catch(error){setError((error as Error).message);throw error}finally{if(generation===observed.current)setLoading(false)}},[adopt])
  const task=view&&taskOf(view),action=task?.actions.find(action=>action.actionId===task.currentActionId)
  const interaction=view&&task&&action?{conversationId:view.state.conversationId,taskId:task.taskId,actionId:action.actionId,workingValues:action.workingValues,status:action.status,...(action.review?{review:action.review}:{}),...(action.boundInputs?{boundInputs:action.boundInputs}:{})}:undefined
  const value=useMemo<TaskController>(()=>({openGcReview,openGcAnalysis,performOperation,freezeAnalysis,workingAnalysis,continueComponent,inspectComponent,resumeComponent,returnToCurrent,view,loading,error,chatPending:hasPendingChat(view?taskOf(view):undefined),interaction,connect,observe,owner,native,detach,launch,refresh,update,prepareTurn,updatePlan,compose,draftTransport,dependency,launchCreation,reportError:setError,setNoticeContainer,registerWorkingFlush,flushWorkingEdits,beginEdit:()=>{editGeneration.current++;if(!editBase.current&&current.current)editBase.current={revision:current.current.state.revision,actionRevision:taskOf(current.current)?.actions.find(action=>action.actionId===taskOf(current.current!)?.currentActionId)?.revision??0,generation:editGeneration.current}},select:async id=>{await perform('select',id)},saveReview:async review=>{await perform('save',review)},saveInput:async input=>{await perform('input',input)},defer:()=>{if(view){const url=new URL(view.projection.originRoute,window.location.origin);url.searchParams.set('agentConversation',view.state.conversationId);url.searchParams.set('agentTask',view.projection.taskId);navigate(url.pathname+url.search)}}}),[openGcReview,openGcAnalysis,performOperation,freezeAnalysis,workingAnalysis,continueComponent,inspectComponent,resumeComponent,returnToCurrent,view,loading,error,interaction,connect,observe,owner,native,detach,launch,refresh,update,prepareTurn,updatePlan,compose,perform,navigate,draftTransport,dependency,launchCreation,registerWorkingFlush,flushWorkingEdits])
  const notice=error&&!errorDismissed?<ChatNotice key={error} data-testid="agent-task-notice" onDismiss={()=>setFailure(previous=>({...previous,dismissed:true}))} actions={<button type="button" onClick={()=>window.location.reload()}>Reload task</button>}>{error}</ChatNotice>:null
  return <Context.Provider value={value}>{children}{noticeContainer?createPortal(<>{notice}<ComponentNavigation /></>,noticeContainer):notice&&<div className="agent-task-notice-fallback">{notice}</div>}</Context.Provider>
}
