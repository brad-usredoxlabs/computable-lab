/** Browser-only fixture: real native controls, no scientific API writes. */
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {FormProposalProvider,FormProposalActions} from '../../src/shared/ai/FormProposal'
import {ParameterForm} from '../../src/analysis/ParameterForm'
import {CompoundAssignmentPanel,type DraftAssignment} from '../../src/run/gc/CompoundAssignmentPanel'
import type {GcCompoundClass} from '../../src/shared/api/client'
import '../../src/run/gc/GcIntegrationReview.css'
import '../../src/run/gc/GcReviewPage.css'
const library=(window as unknown as {proposalReference:GcCompoundClass}).proposalReference
const peaks=Array.from({length:35},(_,index)=>({peak:index+1,rtMin:7+index,startMin:6.9+index,endMin:7.1+index,heightPa:null,areaPaMin:null,areaPaS:null,areaPercent:null,widthMin:null,symmetry:null,saturated:false,flags:[]}))
function Preview(){
 const [active,setActive]=useState(false),[names,setNames]=useState<DraftAssignment[]>([]),[parameters,setParameters]=useState<Record<string,unknown>>({peak_width_s:12}),[receipt,setReceipt]=useState('')
 const baseline={'gc.draftNames':{},'gc.parameters':{peak_width_s:12}}
 return <main className="gc-workflow" style={{maxWidth:1100,margin:'auto',padding:10}}>
  <h1>Form proposal browser fixture</h1><p>Synthetic measured peaks; declared reference identities. This fixture writes no scientific records.</p>
  <button onClick={()=>{setNames(peaks.map((peak,index)=>({peak:peak.peak,compoundId:library.candidates[index+2]!.compoundId,label:library.candidates[index+2]!.name,state:'suggested',evidence:'Scientist-directed table mapping',rtWindowMin:.15})));setParameters({peak_width_s:18});setActive(true)}}>Show proposed mapping and settings</button>
  <FormProposalProvider baseline={baseline} active={active} operation="identify-gc-standard">
   {active&&<FormProposalActions label="Accept assignments and save" busy={false} canAccept onAccept={()=>{setReceipt(JSON.stringify({names,parameters}));setActive(false)}} onReject={()=>{setNames([]);setParameters({peak_width_s:12});setActive(false)}}/>}
   <ParameterForm schema={{type:'object',properties:{peak_width_s:{type:'number',title:'Expected peak width (s)',minimum:0}}}} value={parameters} onChange={setParameters} proposalPath="gc.parameters" testIdPrefix="proposal-params"/>
   <CompoundAssignmentPanel library={library} libraries={[library]} onSelectLibrary={()=>{}} peaks={peaks} selectedPeak={null} onSelectPeak={()=>{}} assignments={names} onAssignmentsChange={setNames} unavailable={library.candidates.slice(0,2).map(item=>({label:item.name,reason:'Scientist-declared solvent-front interference'}))}/>
  </FormProposalProvider>
  <output style={{overflowWrap:'anywhere'}} data-testid="accepted-form">{receipt}</output>
 </main>
}
createRoot(document.getElementById('root')!).render(<Preview/> )
