import {createContext,useContext,type ReactNode} from 'react'
import './FormProposal.css'

export interface FormProposalActionsProps {label:string;busy:boolean;canAccept:boolean;diagnostics?:Array<{message:string}>;onAccept:()=>void;onReject:()=>void;title?:string;description?:ReactNode;busyLabel?:string;children?:ReactNode}
interface FormProposal {baseline:Record<string,unknown>;active:boolean;operation?:string;saving?:boolean;review?:FormProposalActionsProps}
const Context=createContext<FormProposal|null>(null)
export const useFormProposal=()=>useContext(Context)
export function FormProposalProvider({children,...value}:FormProposal&{children:ReactNode}){return <Context.Provider value={value}>{children}</Context.Provider>}
/** Working forms use flat field keys; the value below each key may be a tree. */
export function formValue(fields:Record<string,unknown>,path:string):unknown {
 const key=Object.keys(fields).filter(key=>path===key||path.startsWith(key+'.')).sort((a,b)=>b.length-a.length)[0]
 if(!key)return undefined
 return path.slice(key.length).split('.').filter(Boolean).reduce<unknown>((value,key)=>value&&typeof value==='object'?(value as Record<string,unknown>)[key]:undefined,fields[key])
}
const display=(value:unknown)=>value===undefined||value===null?'empty':typeof value==='string'?value:JSON.stringify(value)
/** Decoration only. The native control, schema and save owner remain in place. */
export function FormProposalField({path,value,previous,children}:{path:string;value:unknown;previous?:unknown;children:ReactNode}) {
 const proposal=useFormProposal(),before=proposal?formValue(proposal.baseline,path)??previous:previous
 if(!proposal?.active||(before==null&&value==null)||JSON.stringify(before)===JSON.stringify(value))return <>{children}</>
 return <div className="form-proposal__field" data-proposed-field={path}>
  {children}<span className="form-proposal__badge">Proposed · not saved</span>
  <details className="form-proposal__difference"><summary>View change</summary><dl><dt>Before</dt><dd>{display(before)}</dd><dt>Proposed</dt><dd>{display(value)}</dd></dl></details>
 </div>
}
export function FormProposalActions({label,busy,canAccept,diagnostics,onAccept,onReject,title,description,busyLabel='Saving…',children}:FormProposalActionsProps) {
 return <section className="form-proposal__actions" aria-label="Review proposed form changes">
  {title&&<h3>{title}</h3>}
  {description??<p>Review the highlighted changes in this form. You can edit them before accepting.</p>}
  {diagnostics?.map((item,index)=><p role="alert" key={index}>{item.message}</p>)}
  <div><button className="form-proposal__accept" type="button" disabled={busy||!canAccept} onClick={onAccept}>{busy?busyLabel:label}</button><button type="button" disabled={busy} onClick={onReject}>Reject changes</button>{children}</div>
 </section>
}
