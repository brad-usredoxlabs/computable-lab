import {act,cleanup,renderHook,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {useWorkingGc} from './useWorkingGc';
import {viewRetention} from '../../../shared/shell/viewRetention/viewRetention';
import {getCurrentUserId} from '../../../shared/api/base';
const mock=vi.hoisted(()=>({task:null as any,working:vi.fn(),evidence:vi.fn(),tabs:{value:null as any}}));
vi.mock('../../../agent/AgentTaskProvider',()=>({useAgentTask:()=>mock.task}));
vi.mock('../../../shared/api/agentTaskClient',()=>({agentTaskApi:{workingAnalysis:mock.working,workingEvidence:mock.evidence}}));
vi.mock('../../../shared/shell/OpenTabsContext',()=>({useOptionalOpenTabs:()=>mock.tabs.value}));
afterEach(()=>{cleanup();viewRetention.clearIdentity(getCurrentUserId() ?? '');vi.resetAllMocks();mock.tabs.value=null});
it('retains a protected-operation reason when a slower successful evidence read completes',async()=>{
 const action={actionId:'working',adapterId:'gc-analysis',input:{runId:'RUN-view'}};
 mock.task={interaction:{conversationId:'CNV-view',actionId:action.actionId},view:{state:{activeTaskId:'task',tasks:[{taskId:'task',currentActionId:action.actionId,actions:[action]}]}},performOperation:vi.fn().mockRejectedValue(new Error('Validated procedure requires pre-run review.'))};
 mock.working.mockResolvedValue({id:'WKA-view',version:1,checkpoint:1,configuration:{standardRef:{id:'standard'},samples:[]},selectedResults:{},jobs:{}});
 let finish!:(value:any)=>void;mock.evidence.mockImplementation(()=>new Promise(resolve=>{finish=resolve}));
 const {result}=renderHook(()=>useWorkingGc('RUN-view'));await waitFor(()=>expect(mock.evidence).toHaveBeenCalledTimes(1));
 await act(async()=>result.current.run());expect(result.current.error).toBe('Validated procedure requires pre-run review.');
 await act(async()=>finish({sessionId:'WKA-view',version:1,checkpoint:1,matrix:{columns:[],rows:[]}}));
 expect(result.current.evidence).toBeTruthy();expect(result.current.error).toBe('Validated procedure requires pre-run review.');
});

it('paints a retained snapshot on remount (warm return) and revalidates from the server',async()=>{
 const action={actionId:'working-rt',adapterId:'gc-analysis',input:{runId:'RUN-rt'}};
 mock.task={interaction:{conversationId:'CNV-rt',actionId:action.actionId},view:{state:{activeTaskId:'task',tasks:[{taskId:'task',currentActionId:action.actionId,actions:[action]}]}},performOperation:vi.fn()};
 const session={id:'WKA-rt',version:2,checkpoint:5,configuration:{standardRef:{id:'std'},samples:[{id:'s1',label:'S1'}]},selectedResults:{},jobs:{}};
 mock.working.mockResolvedValue(session);
 mock.evidence.mockResolvedValue({sessionId:'WKA-rt',version:2,checkpoint:5,matrix:{columns:[],rows:[]}});
 // first mount: load the session, reach the view stage, then deactivate (unmount)
 const first=renderHook(()=>useWorkingGc('RUN-rt'));
 await waitFor(()=>expect(first.result.current.stage).toBe('view'));
 first.unmount();
 // second mount: the retained snapshot paints before any network response
 let resolveWorking!:(value:any)=>void;
 mock.working.mockImplementation(()=>new Promise(resolve=>{resolveWorking=resolve;}));
 const second=renderHook(()=>useWorkingGc('RUN-rt'));
 expect(second.result.current.stage).toBe('view');
 expect(second.result.current.session?.id).toBe('WKA-rt');
 expect(second.result.current.configuration.samples?.[0]?.label).toBe('S1');
 // the normal revalidation flight then converges onto the server session
 await act(async()=>{resolveWorking(session);});
 expect(second.result.current.session?.id).toBe('WKA-rt');
 expect(second.result.current.stage).toBe('view');
});

// Cold deep-link entry (paramless /runs/:runId/analysis, e.g. the run page's
// Analysis links): the parent page registers the workspace tab in an effect
// that runs AFTER this hook's effects (child effects fire first), so the tab
// is absent at mount. Absence must not be mistaken for closure — the first
// departure has to retain, or the first warm return repays the cold cost.
it('retains a snapshot when the workspace tab registers after hook mount',async()=>{
 const action={actionId:'working-dl',adapterId:'gc-analysis',input:{runId:'RUN-dl'}};
 mock.task={interaction:{conversationId:'CNV-dl',actionId:action.actionId},view:{state:{activeTaskId:'task',tasks:[{taskId:'task',currentActionId:action.actionId,actions:[action]}]}},performOperation:vi.fn()};
 const session={id:'WKA-dl',version:1,checkpoint:3,configuration:{standardRef:{id:'std'},samples:[{id:'s1',label:'S1'}]},selectedResults:{},jobs:{}};
 mock.working.mockResolvedValue(session);
 mock.evidence.mockResolvedValue({sessionId:'WKA-dl',version:1,checkpoint:3,matrix:{columns:[],rows:[]}});
 // mount with the tab context present but the GC tab NOT yet registered
 mock.tabs.value={state:{tabs:[]}};
 const first=renderHook(()=>useWorkingGc('RUN-dl'));
 await waitFor(()=>expect(first.result.current.stage).toBe('view'));
 // the parent page's registration effect lands milliseconds later
 mock.tabs.value={state:{tabs:[{tab:{id:'gc-analysis:RUN-dl',kind:'gc-analysis',title:'GC analysis · RUN-dl'}}]}};
 first.rerender(()=>useWorkingGc('RUN-dl'));
 first.unmount();
 // the first departure retained: a remount paints the snapshot before any
 // network response (the revalidation flight is held pending)
 let resolveWorking!:(value:any)=>void;
 mock.working.mockImplementation(()=>new Promise(resolve=>{resolveWorking=resolve;}));
 const second=renderHook(()=>useWorkingGc('RUN-dl'));
 expect(second.result.current.stage).toBe('view');
 expect(second.result.current.session?.id).toBe('WKA-dl');
 expect(second.result.current.configuration.samples?.[0]?.label).toBe('S1');
 await act(async()=>{resolveWorking(session);});
 expect(second.result.current.stage).toBe('view');
});

// A tab that WAS registered for this mount and then disappears is a real
// closure: the retained memory is evicted and the unmount retains nothing.
it('evicts the retained snapshot when an observed tab is closed',async()=>{
 const action={actionId:'working-cl',adapterId:'gc-analysis',input:{runId:'RUN-cl'}};
 mock.task={interaction:{conversationId:'CNV-cl',actionId:action.actionId},view:{state:{activeTaskId:'task',tasks:[{taskId:'task',currentActionId:action.actionId,actions:[action]}]}},performOperation:vi.fn()};
 mock.working.mockResolvedValue({id:'WKA-cl',version:1,checkpoint:1,configuration:{standardRef:{id:'std'},samples:[{id:'s1',label:'S1'}]},selectedResults:{},jobs:{}});
 mock.evidence.mockResolvedValue({sessionId:'WKA-cl',version:1,checkpoint:1,matrix:{columns:[],rows:[]}});
 mock.tabs.value={state:{tabs:[{tab:{id:'gc-analysis:RUN-cl',kind:'gc-analysis',title:'GC analysis · RUN-cl'}}]}};
 const first=renderHook(()=>useWorkingGc('RUN-cl'));
 await waitFor(()=>expect(first.result.current.stage).toBe('view'));
 // the tab is closed while the view is still mounted
 mock.tabs.value={state:{tabs:[]}};
 first.rerender(()=>useWorkingGc('RUN-cl'));
 first.unmount();
 // a remount finds no retained snapshot: cold start, nothing painted before
 // the (held pending) revalidation flight could land
 mock.working.mockImplementation(()=>new Promise(()=>{}));
 const second=renderHook(()=>useWorkingGc('RUN-cl'));
 expect(second.result.current.session).toBeFalsy();
 expect(second.result.current.stage).not.toBe('view');
});

function setupZoom(component: 'gc-analysis' | 'gc-review' = 'gc-analysis') {
  const runId = 'RUN-zoom', action = {actionId:'view', adapterId:component, input:{runId}};
  mock.task = {interaction:{conversationId:'CNV-zoom', actionId:action.actionId},
    view:{state:{activeTaskId:'task', tasks:[{taskId:'task', currentActionId:action.actionId, actions:[action]}]}}};
  const session = {id:'WKA-zoom', version:1, checkpoint:1, configuration:{standardRef:{id:'standard'}, samples:[]}, selectedResults:{}};
  mock.working.mockResolvedValue(session);
  const overview = {sessionId:session.id, version:1, checkpoint:1, evidenceHash:'original', traces:[{timeMin:[0,5,10]}]};
  const detail = {...overview, diagnostics:{sample:'Latest read'}, traces:[{timeMin:[4,5,6]}]};
  mock.evidence.mockResolvedValueOnce(overview).mockResolvedValueOnce(detail);
  return {hook:renderHook(()=>useWorkingGc(runId,component)), session, overview, detail};
}

it.each(['gc-analysis','gc-review'] as const)('resets %s to its full overview while an obsolete zoom finishes', async component => {
  const {hook, overview, detail} = setupZoom(component);
  await waitFor(()=>expect(hook.result.current.evidence).toBe(overview));
  act(()=>hook.result.current.setWindow({startMin:4,endMin:6}));
  await waitFor(()=>expect(hook.result.current.evidence).toBe(detail));
  let finish!: (value:unknown)=>void;
  mock.evidence.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}));
  act(()=>hook.result.current.setWindow({startMin:4.5,endMin:5.5,refStartMin:4,refEndMin:5}));
  const [,requestedWindow,signal] = mock.evidence.mock.lastCall!;
  expect(requestedWindow.refStartMin).toBe(4);
  act(()=>hook.result.current.setWindow(null));
  expect(hook.result.current.evidence?.traces).toBe(overview.traces);
  expect(hook.result.current.evidence?.diagnostics).toBe(detail.diagnostics);
  expect(signal.aborted).toBe(true);
  await act(async()=>finish(detail));
  expect(hook.result.current.evidence?.traces).toBe(overview.traces);
  expect(hook.result.current.evidencePending).toBe(false);
  expect(mock.evidence).toHaveBeenCalledTimes(3);
});

it('requests a new overview after the integration results change while zoomed', async () => {
  const {hook, session, overview, detail} = setupZoom();
  await waitFor(()=>expect(hook.result.current.evidence).toBe(overview));
  act(()=>hook.result.current.setWindow({startMin:4,endMin:6}));
  await waitFor(()=>expect(hook.result.current.evidence).toBe(detail));
  const changed = {...detail, checkpoint:2, evidenceHash:'new result'};
  mock.working.mockResolvedValue({...session,checkpoint:2,selectedResults:{egg:{analysisRunId:'new'}}});
  mock.evidence.mockResolvedValueOnce(changed);
  await act(async()=>hook.result.current.reload());
  await waitFor(()=>expect(hook.result.current.evidence).toBe(changed));
  const fresh = {...overview,checkpoint:2,evidenceHash:'new result'};
  mock.evidence.mockResolvedValueOnce(fresh);
  act(()=>hook.result.current.setWindow(null));
  await waitFor(()=>expect(hook.result.current.evidence).toBe(fresh));
  expect(mock.evidence.mock.calls.map(([,window])=>window?.startMin)).toEqual([undefined,4,4,undefined]);
});

it('does not reuse an overview when the detailed read reports different evidence for that version', async () => {
  const {hook, overview, detail} = setupZoom();
  await waitFor(()=>expect(hook.result.current.evidence).toBe(overview));
  mock.evidence.mockReset();
  const changedDetail = {...detail,evidenceHash:'updated evidence'};
  mock.evidence.mockResolvedValueOnce(changedDetail);
  act(()=>hook.result.current.setWindow({startMin:4,endMin:6}));
  await waitFor(()=>expect(hook.result.current.evidence).toBe(changedDetail));
  const refreshed = {...overview,evidenceHash:'updated evidence'};
  mock.evidence.mockResolvedValueOnce(refreshed);
  act(()=>hook.result.current.setWindow(null));
  await waitFor(()=>expect(hook.result.current.evidence).toBe(refreshed));
  expect(mock.evidence.mock.calls.map(([,window])=>window?.startMin)).toEqual([4,undefined]);
});

it("updates the visible identities from the edit receipt, preserving the plot and obtaining a fresh proof for Save", async () => {
  const id = "WKA-names";
  const oldDraft = {analysisRunId:"ANR", peakArtifactId:"PEAKS", peakArtifactRevision:"rev", assignments:[]};
  const draft = {...oldDraft,assignments:[{label:"C20:0 arachidate"}]};
  const action = {actionId:"standard",adapterId:"gc-review",input:{runId:"RUN"},workingValues:{workingAnalysisId:id}};
  const before = {id,version:2,checkpoint:3,jobs:{},selectedResults:{},configuration:{standardSource:{source:{measurementId:"M"}},samples:[]}};
  const updated = {...before,version:3,checkpoint:4,domainState:{standardDrafts:{ANR:draft}}};
  const evidence = {sessionId:id,version:2,checkpoint:3,evidenceHash:"before",standardReview:{editable:true,draft:oldDraft},traces:[{id:"__standard"}]};
  mock.task={interaction:{conversationId:"CNV",actionId:"standard"},view:{state:{activeTaskId:"task",tasks:[{taskId:"task",currentActionId:"standard",actions:[action]}]}},performOperation:vi.fn().mockResolvedValue(updated)};
  mock.working.mockResolvedValue(before);
  mock.evidence.mockResolvedValue(evidence);
  const {result}=renderHook(()=>useWorkingGc("RUN","gc-review"));
  await waitFor(()=>expect(result.current.evidence).toBe(evidence));
  await act(async()=>{await result.current.identify({assignmentChanges:[{peak:1,assignmentState:"verified"}]});});
  expect(result.current.evidence?.standardReview?.draft).toBe(draft);
  expect(result.current.evidence?.traces).toBe(evidence.traces);
  expect(result.current.evidencePending).toBe(false);
  expect(mock.evidence).toHaveBeenCalledTimes(1);
  const verified={...evidence,version:3,checkpoint:4,evidenceHash:"verified"};
  mock.evidence.mockResolvedValue(verified);
  expect(await result.current.currentStandardEvidence()).toBe(verified);
  mock.working.mockResolvedValue({...updated,version:4,checkpoint:5});
  mock.evidence.mockResolvedValue({...verified,version:4,checkpoint:5,evidenceHash:"external"});
  await act(async()=>{await result.current.reload()});
  await waitFor(()=>expect(result.current.evidence?.evidenceHash).toBe("external"));
});
