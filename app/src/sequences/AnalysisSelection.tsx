import {useEffect,useState} from 'react'
export interface AlignmentSelection {sequenceIds:string[];start:number;end:number}
/** Selection inspects the saved alignment; it never changes its input rows. */
export function AnalysisSelection({rows,labels={},value,onChange,disabled=false}:{rows:any[];labels?:Record<string,string>;value?:Partial<AlignmentSelection>;onChange:(value:AlignmentSelection)=>void;disabled?:boolean}){
 const width=String(rows[0]?.aligned??'').length,[start,setStart]=useState(String(value?.start??1)),[end,setEnd]=useState(String(value?.end??width)),[selected,setSelected]=useState<string[]>(value?.sequenceIds??[]);
 useEffect(()=>{setStart(String(value?.start??1));setEnd(String(value?.end??width));setSelected(value?.sequenceIds??[])},[value?.start,value?.end,JSON.stringify(value?.sequenceIds),width]);
 if(!rows.length)return null;
 const valid=Number.isInteger(Number(start))&&Number.isInteger(Number(end))&&Number(start)>=1&&Number(end)>=Number(start)&&Number(end)<=width;
 return <fieldset disabled={disabled} className="analysis-selection"><legend>Inspect alignment rows and columns</legend><p>Columns and source positions are 1-based inclusive. Gaps have no source coordinate. This selection preserves the saved alignment.</p>
  {rows.map(row=><label key={row.sequenceId}><input type="checkbox" checked={selected.includes(row.sequenceId)} onChange={e=>setSelected(e.target.checked?[...selected,row.sequenceId]:selected.filter(id=>id!==row.sequenceId))}/>Inspect {labels[row.sequenceId]??row.sequenceId}</label>)}
  <label>Inspection start column<input aria-label="Inspection start column" type="number" min={1} max={width} value={start} onChange={e=>setStart(e.target.value)}/></label><label>Inspection end column<input aria-label="Inspection end column" type="number" min={1} max={width} value={end} onChange={e=>setEnd(e.target.value)}/></label>
  <button disabled={!valid} onClick={()=>onChange({sequenceIds:selected,start:Number(start),end:Number(end)})}>Apply inspection selection</button><p>Empty row selection includes all rows. Selected columns: {value?.start??1}–{value?.end??width}.</p>
 </fieldset>;
}
