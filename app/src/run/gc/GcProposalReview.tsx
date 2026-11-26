import {FormProposalActions,useFormProposal} from '../../shared/ai/FormProposal'
import './GcProposalReview.css'
import {GcAssignmentChanges,type AssignmentChange} from './GcAssignmentChanges'

type Fields=Record<string,unknown>
const object=(value:unknown):Fields=>value&&typeof value==='object'&&!Array.isArray(value)?value as Fields:{}
const text=(value:unknown)=>value==null?'Not set':typeof value==='boolean'?(value?'Yes':'No'):String(value)
interface Change {path:string;label:string;before:unknown;after:unknown}
export function revealGcProposalBoard(board:HTMLElement|null,container:HTMLElement|null){
 if(!board)return
 if(board instanceof HTMLDetailsElement)board.open=true
 const controls=container?.querySelector<HTMLElement>('.gc-proposal-review')
 board.style.scrollMarginTop=`${(controls?.getBoundingClientRect().height??0)+12}px`
 board.scrollIntoView?.({block:'start'});board.focus({preventScroll:true})
}
/** Show changed leaves with the native schema's labels, including individual
 * timed-event values. The compiled native review remains the save authority. */
export function gcParameterChanges(before:Fields,after:Fields,schema:Fields):Change[]{
 const changes:Change[]=[]
 function visit(old:unknown,value:unknown,node:Fields,path:string,label:string){
  if(JSON.stringify(old)===JSON.stringify(value))return
  if(Array.isArray(old)||Array.isArray(value)){
   const left=Array.isArray(old)?old:[],right=Array.isArray(value)?value:[]
   // Timed events are identified by their declared time, so adding an event
   // does not make unchanged later events look edited.
   const timed=path==='timed_events'&&[...left,...right].every(item=>typeof object(item).at_min==='number')&&[left,right].every(items=>new Set(items.map(item=>object(item).at_min)).size===items.length)
   const keys=timed?[...new Set([...left,...right].map(item=>Number(object(item).at_min)))]:Array.from({length:Math.max(left.length,right.length)},(_,i)=>i)
   for(const key of keys){
    const a=timed?left.find(item=>object(item).at_min===key):left[key],b=timed?right.find(item=>object(item).at_min===key):right[key]
    visit(a,b,object(node.items),`${path}.${key}`,timed?`From ${key} min`:`${label} ${key+1}`)
   }
  }else if(old&&typeof old==='object'||value&&typeof value==='object'){
   const left=object(old),right=object(value),properties=object(node.properties)
   for(const key of new Set([...Object.keys(left),...Object.keys(right)])){
    const child=object(properties[key]),name=String(child.title??key.replace(/_/g,' '))
    visit(left[key],right[key],child,path?`${path}.${key}`:key,label?`${label} · ${name}`:name)
   }
  }else changes.push({path,label,before:old,after:value})
 }
 visit(before,after,schema,'','')
 return changes
}

export function GcProposalReview({parameters,parameterSchema,fieldScope='gc',areaRejectField,areaReject,assignmentChanges=[],onEdit}:{parameters:Fields;parameterSchema:Fields;fieldScope?:string;areaRejectField?:string;areaReject?:unknown;assignmentChanges?:AssignmentChange[];onEdit:()=>void}){
 const proposal=useFormProposal()
 if(!proposal?.active||!proposal.review)return null
 const integration=proposal.operation==='integrate-gc',assignments=proposal.operation==='identify-gc-standard'
 const before={...object(proposal.baseline[fieldScope+'.parameters'])},after={...parameters}
 const changes=gcParameterChanges(before,after,parameterSchema)
 const priorArea=object(proposal.baseline[fieldScope+'.areaReject']),nextArea=object(areaReject)
 if(areaRejectField&&(priorArea.value!==undefined||nextArea.value!==undefined)){
  const a=`${priorArea.value??before[areaRejectField]??'Not set'} ${priorArea.unit??'pA*min'}`,b=`${nextArea.value??after[areaRejectField]??'Not set'} ${nextArea.unit??'pA*min'}`
  if(a!==b)changes.push({path:'areaReject',label:'Area reject threshold',before:a,after:b})
 }
 return <div className="gc-proposal-review" data-testid="gc-proposal-review">
  <FormProposalActions {...proposal.review}
   title={integration?'Proposed integration change':assignments?'Proposed peak assignments':'Proposed changes'}
   label={integration?'Accept and re-integrate':proposal.review.label}
   busyLabel={proposal.review.busyLabel??(integration?'Accepting and integrating…':'Saving…')}
   description={integration?<>
    {changes.length>0?<ul className="gc-proposal-review__changes">{changes.map(change=><li key={change.path}><span>{change.label}</span><strong>{text(change.before)} → {text(change.after)}</strong></li>)}</ul>:<p>Review these integration settings.</p>}
    <p>Accepting saves these settings and runs a new integration.</p>
   </>:assignments?<GcAssignmentChanges changes={assignmentChanges}/>:<p>Review the proposed values, then accept once.</p>}
  >
   <button type="button" disabled={proposal.review.busy} onClick={onEdit}>{integration?'Edit settings':'Inspect changes'}</button>
  </FormProposalActions>
 </div>
}
