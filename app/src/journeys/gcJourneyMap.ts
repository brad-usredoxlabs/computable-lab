import type {JourneyMapModel} from './JourneyMap'

export interface GcJourneyFacts {
  id:string;attached:boolean;runId?:string|null;runStatus?:string|null;detected?:number
  named?:number;pendingNames?:number;methodId?:string;peakArtifactId?:string;reviewed?:boolean
}
export function gcJourneyMap(facts:GcJourneyFacts):JourneyMapModel{
  const integrated=facts.runStatus==='succeeded',failed=facts.runStatus==='failed',named=!!facts.named
  const currentStepId=!facts.attached?'attach':!integrated?'integrate':!named?'identify':'compare'
  return {id:facts.id,title:'GC standard and sample comparison',currentStepId,lanes:[{id:'main',label:'GC workflow',steps:[
    {id:'attach',label:'Attach acquisition',description:'Select the original acquisition and method. Saved attachment records retain the original files and source identities.',status:facts.attached?'completed':'current'},
    {id:'integrate',label:'Integrate trace',description:'Inspect the signal and declared settings. Integrate explicitly runs the peak integrator; inspecting saved results runs nothing.',status:failed?'attention':integrated?'completed':facts.attached?'current':'expected',detail:facts.runId?`${facts.runId} · ${facts.runStatus??'saved attempt'}${integrated?` · ${facts.detected??0} detected peaks`:''}`:'No saved integration.',sources:facts.runId?[{recordId:facts.runId,label:'Integration'}]:[],canOpen:facts.attached,...(failed?{attention:'The latest integration failed. Inspect that saved attempt before reviewing a new one.'}:{})},
    {id:'identify',label:'Identify peaks',description:'Review or revise compound assignments against the measured trace. Saving creates a new recorded decision; earlier results remain in history.',status:integrated?(named?'completed':'current'):'expected',detail:`${facts.named??0} saved names · ${facts.pendingNames??0} unsaved changes. Unmatched peaks remain unresolved.`,sources:[...(facts.methodId?[{recordId:facts.methodId,label:'Peak assignments'}]:[]),...(facts.peakArtifactId?[{recordId:facts.peakArtifactId,label:'Measured peaks'}]:[])],canOpen:integrated},
    {id:'compare',label:'Compare a sample',description:'Inspect a sample against the saved standard assignments. This board produces a provisional preview; saved quantitative analysis retains its separate native workflow.',status:named?'current':'expected',canOpen:named,...((facts.pendingNames??0)>0?{attention:'Assignments are being revised. The comparison still uses the last saved names; save the revision, then refresh the comparison.'}:{})},
  ]}]}
}
