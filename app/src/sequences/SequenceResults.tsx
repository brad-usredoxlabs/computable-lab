import type {ReactNode} from 'react'
export function SequenceResults({manifest,labels={},overlays,regions=[]}:{manifest:any;labels?:Record<string,string>;overlays?:ReactNode;regions?:Array<{start:number;end:number}>}) {
 if(!manifest)return null
 return <section aria-label="Analysis results">
  {(manifest.logs??[]).map((x:any,i:number)=><p className="sequence-hint" key={i}>{x.message}</p>)}
  {(manifest.artifacts??[]).map((artifact:any)=><div key={artifact.name}>
   <h3>{artifact.name}</h3>
   {artifact.dataKind==='alignment' && Array.isArray(artifact.value) ? <><div className="sequence-alignment" tabIndex={0} aria-label="Aligned sequences">{artifact.value.map((row:any,i:number)=><div key={i}><strong>{labels[row.sequenceId]??row.sequenceId}</strong><small>{row.revisionId}</small><pre>{highlightRegions(row.aligned,regions)}</pre></div>)}{overlays}</div><details><summary>Alignment coordinate maps</summary><pre>{JSON.stringify(artifact.value.map((row:any)=>({sequenceId:row.sequenceId,revisionId:row.revisionId,strand:row.strand??'forward',coordinateConvention:'one-based-inclusive',gapCoordinate:null,coordinateMap:row.coordinateMap})),null,2)}</pre></details></>
   : Array.isArray(artifact.value)&&artifact.value.length>0 ? <div className="sequence-table-scroll"><table><thead><tr>{Object.keys(artifact.value[0]).map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>{artifact.value.map((row:any,i:number)=><tr key={i}>{Object.entries(row).map(([k,v])=><td key={k}>{typeof v==='object'?<details><summary>Details</summary><pre>{JSON.stringify(v,null,2)}</pre></details>:k==='residues'?<details><summary>{String(v).length} bases</summary><pre>{String(v)}</pre></details>:String(v)}</td>)}</tr>)}</tbody></table></div>
   : artifact.dataReferenceRef ? <p>Result stored as <a href={`/record/${artifact.dataReferenceRef.id}`}>{artifact.dataReferenceRef.id}</a>.</p>
   : <p>No matching results.</p>}
  </div>)}
 </section>
}

function highlightRegions(aligned:string,regions:Array<{start:number;end:number}>){
 if(!regions.length)return aligned
 const edges=[...new Set([0,aligned.length,...regions.flatMap(r=>[r.start-1,r.end]).filter(i=>Number.isInteger(i)&&i>=0&&i<=aligned.length)])].sort((a,b)=>a-b)
 return edges.slice(0,-1).map((start,i)=>regions.some(r=>start>=r.start-1&&start<r.end)?<mark key={start} title={`Selected alignment columns ${start+1}–${edges[i+1]}`}>{aligned.slice(start,edges[i+1])}</mark>:<span key={start}>{aligned.slice(start,edges[i+1])}</span>)
}
