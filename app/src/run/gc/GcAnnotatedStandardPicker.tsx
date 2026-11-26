export type AnnotatedStandardOption={recordId:string;ref:Record<string,unknown>;available:boolean;diagnostic?:string;payload:{title?:string;createdAt?:string;assignments?:Array<{label:string;expected_rt_min?:number;assignment_state?:string}>;unavailable?:Array<{label:string;reason:string}>;unassignedPeaks?:number[];unassignedReason?:string;limitations?:string[]}}

/** Selection is explicit. Rendering a standard never saves or integrates it. */
export function GcAnnotatedStandardPicker({standards,selectedId,disabled,onSelect}:{standards:AnnotatedStandardOption[];selectedId:string;disabled:boolean;onSelect:(standard:AnnotatedStandardOption|null)=>void}){
 const selected=standards.find(s=>s.recordId===selectedId)
 return <section aria-label="Standard handoff">
  <label>Annotated standard<select aria-label="Annotated standard" value={selectedId} disabled={disabled} onChange={e=>onSelect(standards.find(s=>s.recordId===e.target.value)??null)}><option value="">Choose an accepted standard review</option>{standards.map(s=><option key={s.recordId} value={s.recordId} disabled={!s.available}>{s.payload.title??s.recordId} · {s.payload.createdAt??'reviewed'}{!s.available?' · unavailable':''}</option>)}</select></label>
  {!standards.length&&<p>Finish and accept a standard review to make its annotated standard available here. Existing reviews need an explicit completion review to publish this output.</p>}
  {selectedId&&!selected&&<p role="alert">The selected standard is no longer available. Choose a readable accepted standard review.</p>}
  {selected&&!selected.available&&<p role="alert">{selected.diagnostic??'This standard is unavailable. Review its sources before continuing.'}</p>}
  {selected?.available&&<details><summary>Reviewed standard identities and limitations</summary><ul>{selected.payload.assignments?.map((a,i)=><li key={i}>{a.label} · {a.expected_rt_min} min{a.assignment_state?' · '+a.assignment_state:''}</li>)}</ul>{selected.payload.unavailable?.map((item,i)=><p key={i}>{item.label}: {item.reason}</p>)}{!!selected.payload.unassignedPeaks?.length&&<p>Unassigned peaks: {selected.payload.unassignedPeaks.join(', ')}. {selected.payload.unassignedReason}</p>}{selected.payload.limitations?.map((text,i)=><p key={i}>{text}</p>)}</details>}
 </section>
}
