/** Browser-only fixture: the real parameter-advice surface and the native
 * FormProposal primitives over native-style Primer3 design controls.
 * The contract and the proposal are injected by the spec; nothing here writes
 * scientific records or calls an engine. */
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {FormProposalProvider,FormProposalActions,FormProposalField} from '../../src/shared/ai/FormProposal'
import {PrimerDesignParameterAdvice} from '../../src/sequences/PrimerDesignParameterAdvice'
import '../../src/shared/ai/FormProposal.css'
type Fields=Record<string,any>
const baseline:Fields={settings:{mode:'generate',placement:'within',pickProbe:false,requireAllTargets:true,productMin:100,productMax:300,excludedRegions:[],constraints:{PRIMER_MIN_SIZE:18,PRIMER_OPT_SIZE:20,PRIMER_MAX_SIZE:27,PRIMER_MIN_TM:57,PRIMER_MAX_TM:63}}}
const probeDefaults:Record<string,number>={PRIMER_INTERNAL_MIN_SIZE:18,PRIMER_INTERNAL_OPT_SIZE:20,PRIMER_INTERNAL_MAX_SIZE:27,PRIMER_INTERNAL_MIN_TM:57,PRIMER_INTERNAL_MAX_TM:63}
const proposed=(current:Fields):Fields=>JSON.parse(JSON.stringify({...current,settings:{...current.settings,pickProbe:true,constraints:{...current.settings.constraints,PRIMER_MIN_SIZE:20,...probeDefaults}}}))
const primerParameters=['PRIMER_MIN_SIZE','PRIMER_OPT_SIZE','PRIMER_MAX_SIZE','PRIMER_MIN_TM','PRIMER_MAX_TM'] as const
const probeParameters=['PRIMER_INTERNAL_MIN_SIZE','PRIMER_INTERNAL_OPT_SIZE','PRIMER_INTERNAL_MAX_SIZE','PRIMER_INTERNAL_MIN_TM','PRIMER_INTERNAL_MAX_TM'] as const
function ParameterControl({path,value,onChange}:{path:string;value:unknown;onChange:(value:unknown)=>void}){
 return <FormProposalField path={path} value={value}><label>{path.split('.').at(-1)}<input data-testid={'primer-fixture-'+path} value={value==null?'':String(value)} onChange={e=>onChange(e.target.value===''?null:Number(e.target.value))}/></label></FormProposalField>
}
function Preview(){
 const contract=(window as unknown as {primerContract:Record<string,any>}).primerContract
 const [active,setActive]=useState(false),[receipt,setReceipt]=useState('')
 const [fields,setFields]=useState<Fields>(JSON.parse(JSON.stringify(baseline)))
 const setParameter=(path:string,value:unknown)=>setFields(previous=>{const next=JSON.parse(JSON.stringify(previous));const parts=path.split('.');let cursor=next;for(const part of parts.slice(0,-1))cursor=cursor[part];cursor[parts.at(-1)!]=value;return next})
 const settings=fields.settings
 return <main style={{maxWidth:1100,margin:'auto',padding:10}}>
  <h1>Primer design parameters browser fixture</h1>
  <p>Synthetic reviewed settings from the versioned engine-semantics contract. This fixture writes no scientific records.</p>
  <PrimerDesignParameterAdvice contract={contract}/>
  <button onClick={()=>{setFields(proposed(fields));setActive(true)}}>Show proposed parameters</button>
  <FormProposalProvider baseline={baseline} active={active} operation="prepare_primer_design">
   {active&&<FormProposalActions label="Accept proposed preparation" busy={false} canAccept onAccept={()=>{setReceipt(JSON.stringify(fields.settings));setActive(false)}} onReject={()=>{setFields(JSON.parse(JSON.stringify(baseline)));setActive(false)}}/>}
   <fieldset><legend>Primer limits</legend>
    {primerParameters.map(name=><ParameterControl key={name} path={'settings.constraints.'+name} value={settings.constraints?.[name]} onChange={value=>setParameter('settings.constraints.'+name,value)}/>)}
   </fieldset>
   <fieldset><legend>Design mode</legend>
    <FormProposalField path="settings.pickProbe" value={settings.pickProbe}><label><input data-testid="primer-fixture-settings.pickProbe" type="checkbox" checked={Boolean(settings.pickProbe)} onChange={e=>setParameter('settings.pickProbe',e.target.checked)}/> Include an internal probe</label></FormProposalField>
   </fieldset>
   {settings.pickProbe&&<fieldset><legend>Probe limits</legend>
    {probeParameters.map(name=><ParameterControl key={name} path={'settings.constraints.'+name} value={settings.constraints?.[name]} onChange={value=>setParameter('settings.constraints.'+name,value)}/>)}
   </fieldset>}
  </FormProposalProvider>
  <output style={{overflowWrap:'anywhere'}} data-testid="accepted-form">{receipt}</output>
 </main>
}
createRoot(document.getElementById('root')!).render(<Preview/>)