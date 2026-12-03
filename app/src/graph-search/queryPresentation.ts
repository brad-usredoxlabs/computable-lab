import type {BindingCell,BindingRow,QuerySourceVersion,ComposableGraphResult,ComposableCatalog} from '../../../server/src/graph-query/composableTypes'
import type {SurfaceContext} from '../shared/context/SurfaceContext'
export function sourceIdentity(source:QuerySourceVersion){return source.kind==='record'?source.ref.id:source.kind==='record-commit'?source.recordId:source.entryId}
export function sourceVersion(source:QuerySourceVersion){return source.kind==='record'?source.ref.revisionRef.id:source.kind==='record-commit'?source.commit:'Private retained version '+source.integrityHash}
export function cellText(cell:BindingCell|undefined):string{
 if(!cell)return 'Unavailable'
 switch(cell.type){case 'null':return cell.reason==='unbound'?'No matching value':cell.reason==='not-recorded'?'Not recorded':'Unavailable';case 'reference':return cell.value.id;case 'quantity':return `${cell.value} ${cell.unit}`;case 'boolean':return cell.value?'Yes':'No';case 'citations':return cell.value.map(c=>c.excerpt).join(' ');default:return String(cell.value)}
}
export function coverageText(result:ComposableGraphResult){const count=result.coverage.count;return count.kind==='exact'?`${count.value} total matches in accessible sources`:count.kind==='lower-bound'?`At least ${count.value} matches in accessible sources; coverage is incomplete`:'Total unknown; coverage is incomplete'}
export function selectionContext(rows:BindingRow[],column:string,prompt:string,catalog?:ComposableCatalog):SurfaceContext{
 const refs=rows.flatMap(row=>{const cell=row.values[column];return cell?.type==='reference'?[cell.value]:[]}),unique=[...new Map(refs.map(ref=>[JSON.stringify(ref),ref])).values()]
 return {surface:'find',active:{objectType:'query-selection',objectId:'query-selection',label:`Selected ${column}`},prompt,selection:unique.map(ref=>({ref:{kind:'record',id:sourceIdentity(ref.source),type:ref.source.kind==='record'?ref.source.ref.type:ref.source.kind==='record-commit'?catalog?.nodes.find(n=>n.schemaId===(ref.source as Extract<QuerySourceVersion,{kind:'record-commit'}>).schemaId)?.id??ref.kind:ref.kind,label:ref.id},data:{column,queryReference:ref}}))}
}
