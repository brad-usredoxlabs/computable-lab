/** Browser-only fixture: the real parameter-advice surface and the native
 * FormProposal primitives over native-style specificity parameter controls.
 * The contract and the proposal are injected by the spec; nothing here writes
 * scientific records or calls an engine. */
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {FormProposalProvider,FormProposalActions,FormProposalField} from '../../src/shared/ai/FormProposal'
import {SpecificityParameterAdvice} from '../../src/sequences/SpecificityParameterAdvice'
import '../../src/shared/ai/FormProposal.css'
type Fields=Record<string,any>
const baseline:Fields={specificity:{checks:{blastn:{parameters:{task:'blastn-short',evalue:10,maxHits:100,dust:false}}}}}
const proposed=(current:Fields):Fields=>JSON.parse(JSON.stringify({...current,specificity:{checks:{...current.specificity.checks,blastn:{parameters:{...current.specificity.checks.blastn.parameters,evalue:1}},pcr:{parameters:{minLength:50,maxLength:1000,maxMismatches:0,exactThreePrime:3,maxProducts:100}}}}}))
const blastnParameters=['task','evalue','maxHits','dust'] as const
const pcrParameters=['minLength','maxLength','maxMismatches','exactThreePrime','maxProducts'] as const
function ParameterControl({path,value,onChange}:{path:string;value:unknown;onChange:(value:unknown)=>void}){
 return <FormProposalField path={path} value={value}><label>{path.split('.').at(-1)}<input data-testid={'specificity-fixture-'+path} value={value==null?'':String(value)} onChange={e=>onChange(e.target.value===''?null:e.target.value)}/></label></FormProposalField>
}
function Preview(){
 const contract=(window as unknown as {specificityContract:Record<string,any>}).specificityContract
 const [active,setActive]=useState(false),[receipt,setReceipt]=useState('')
 const [fields,setFields]=useState<Fields>(JSON.parse(JSON.stringify(baseline)))
 const setParameter=(path:string,value:unknown)=>setFields(previous=>{const next=JSON.parse(JSON.stringify(previous));const parts=path.split('.');let cursor=next;for(const part of parts.slice(0,-1))cursor=cursor[part];cursor[parts.at(-1)!]=Number.isNaN(Number(value))||value===null?value:Number(value);return next})
 const checks=fields.specificity.checks
 return <main style={{maxWidth:1100,margin:'auto',padding:10}}>
  <h1>Specificity parameters browser fixture</h1>
  <p>Synthetic reviewed settings from the versioned engine-semantics contract. This fixture writes no scientific records.</p>
  <SpecificityParameterAdvice contract={contract}/>
  <button onClick={()=>{setFields(proposed(fields));setActive(true)}}>Show proposed parameters</button>
  <FormProposalProvider baseline={baseline} active={active} operation="prepare_specificity">
   {active&&<FormProposalActions label="Accept proposed preparation" busy={false} canAccept onAccept={()=>{setReceipt(JSON.stringify(fields.specificity));setActive(false)}} onReject={()=>{setFields(JSON.parse(JSON.stringify(baseline)));setActive(false)}}/>}
   <fieldset><legend>BLASTn settings</legend>
    {blastnParameters.map(name=><ParameterControl key={name} path={'specificity.checks.blastn.parameters.'+name} value={checks.blastn?.parameters?.[name]} onChange={value=>setParameter('specificity.checks.blastn.parameters.'+name,value)}/>)}
   </fieldset>
   {checks.pcr&&<fieldset><legend>Virtual PCR settings</legend>
    {pcrParameters.map(name=><ParameterControl key={name} path={'specificity.checks.pcr.parameters.'+name} value={checks.pcr.parameters?.[name]} onChange={value=>setParameter('specificity.checks.pcr.parameters.'+name,value)}/>)}
   </fieldset>}
  </FormProposalProvider>
  <output style={{overflowWrap:'anywhere'}} data-testid="accepted-form">{receipt}</output>
 </main>
}
createRoot(document.getElementById('root')!).render(<Preview/>)
