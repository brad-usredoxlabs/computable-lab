import type {ProtocolMethodView} from '../../types/protocolWorkbench'
export function LocalMethodSummary({method}:{method:NonNullable<ProtocolMethodView['localMethod']>}){
 return <><p role="status">{method.requiresReview?'Local method needs review before realization.':'Reviewed local method'}</p><details data-testid="local-method-summary"><summary>Local method changes and material choices</summary>
  {method.rationale&&<p>{method.rationale}</p>}
  {method.diagnostics.map((message,index)=><p key={index} role="status">{message}</p>)}
  {method.materials.map((row,index)=><section key={index}><strong>{row.role} → {row.label}</strong>{row.quantity&&<p>{row.quantity.value} {row.quantity.unit} ({row.quantity.dimension})</p>}<p>{row.rationale}</p>{row.compatibility&&<><p>{row.compatibility.status==='unresolved'?'Compatibility unresolved':'Scientist reviewed compatibility'}</p><ul>{row.compatibility.assumptions.map((assumption,i)=><li key={i}>{assumption}</li>)}</ul></>}<details><summary>Saved formulation details</summary><pre>{JSON.stringify(row.material,null,2)}</pre></details></section>)}
  {!!method.omittedStepIds?.length&&<p>Omitted source steps: {method.omittedStepIds.join(', ')}.</p>}
  <ul>{method.stepOrigins.map(step=><li key={step.stepId}>{step.stepId}: {step.origin==='source'?'retains source identity':'local addition'}</li>)}</ul>
 </details></>
}
