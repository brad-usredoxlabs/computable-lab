/** Browser fixture: actual native proposal, schema form and plot; local state only. */
import React,{useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {FormProposalProvider} from '../../src/shared/ai/FormProposal'
import {GcProposalReview} from '../../src/run/gc/GcProposalReview'
import {ParameterForm} from '../../src/analysis/ParameterForm'
import {ChromatogramView} from '../../src/analysis/ChromatogramView'
import '../../src/run/gc/GcIntegrationReview.css'
import '../../src/run/gc/GcReviewPage.css'
const baseline={peak_width_s:12,area_reject_pa_min:1.666667,manual_splits:[{at_min:44.907}],timed_events:[{at_min:4.22,integration:'off'},{at_min:6.85,integration:'on'},{at_min:40,integration:'on',area_reject_pa_min:2}]}
const schema={type:'object',properties:{peak_width_s:{type:'number',title:'Expected peak width (s)'},area_reject_pa_min:{type:'number',title:'Minimum peak area (pA·min)'},timed_events:{type:'array',title:'Timed integration events',items:{type:'object',properties:{at_min:{type:'number',title:'Time (min)'},integration:{type:'string',enum:['on','off'],title:'Integration'},area_reject_pa_min:{type:'number',title:'Minimum peak area (pA·min)'}}}}}}
function Preview(){
 const [parameters,setParameters]=useState<Record<string,unknown>>({...baseline,timed_events:baseline.timed_events.map(event=>event.at_min===40?{...event,area_reject_pa_min:.5}:event)}),[active,setActive]=useState(true),[accepted,setAccepted]=useState(0),[saved,setSaved]=useState(''),settings=useRef<HTMLDetailsElement>(null)
 return <main className="gc-workflow" style={{height:'100vh',maxWidth:1100,margin:'auto'}}>
  <h1>GC standard review</h1><p>Browser fixture — local state only</p>
  <FormProposalProvider baseline={{'gc.parameters':baseline}} active={active} operation="integrate-gc" review={{label:'Accept and re-integrate',canAccept:true,busy:false,onAccept:()=>{setSaved(JSON.stringify(parameters));setAccepted(count=>count+1);setActive(false)},onReject:()=>{setParameters(baseline);setActive(false)}}}>
   <section className="gc-review">
    <GcProposalReview parameters={parameters} parameterSchema={schema} onEdit={()=>{if(settings.current){settings.current.open=true;settings.current.scrollIntoView({block:'center'})}}}/>
    <h2>Chromatogram review</h2><p>20201024-RESTEK-RESTEK-H.D</p>
    <details ref={settings}><summary>Integration settings</summary><ParameterForm value={parameters} onChange={setParameters} schema={schema} testIdPrefix="fixture-params" proposalPath="gc.parameters"/></details>
    <ChromatogramView artifact={{id:'fixture-signal',name:'signal_plus_baseline',dataKind:'signal',inlineValue:{axis:Array.from({length:1000},(_,i)=>40+i/200),values:Array.from({length:1000},(_,i)=>100*Math.exp(-Math.pow((i-521)/12,2))+20*Math.exp(-Math.pow((i-562)/4,2))+80*Math.exp(-Math.pow((i-654)/12,2))),axis_units:'min',value_units:'pA'}}}/>
    <p>Measured peaks and provisional assignments</p>
    <div style={{height:1400}}>The remainder of the review</div>
   </section>
  </FormProposalProvider>
  <output data-testid="accepted-count">{accepted}</output><output data-testid="accepted-parameters">{saved}</output>
 </main>
}
createRoot(document.getElementById('root')!).render(<Preview/> )
