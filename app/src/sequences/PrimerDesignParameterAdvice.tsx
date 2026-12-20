/** Per-parameter meaning, coupling and limit text for the native Primer3
 * design settings, sourced from the versioned engine-semantics contract
 * published by the native owner (`source().engineContract`). This surface
 * never invents meanings: when the contract is unavailable it says so
 * explicitly instead of substituting prose of its own. */
export function PrimerDesignParameterAdvice({contract}:{contract:Record<string,any>|null|undefined}){
 if(!contract||typeof contract!=='object'||!contract.operations)return <p role="status" data-testid="primer-design-parameter-advice">Parameter semantics unavailable: the versioned engine-semantics contract did not load. Settings remain editable; no parameter meanings are implied.</p>
 return <section aria-label="Parameter meanings from the engine-semantics contract" data-testid="primer-design-parameter-advice">
  <p>Meanings, couplings and limits come from the versioned Primer3 engine-semantics contract (v{String(contract.version)}). They describe what each setting does; they are not the result of any run.</p>
  {Object.entries(contract.operations).map(([operation,declared]:[string,any])=><details key={operation} open><summary>{operation}</summary>
   {Object.entries(declared?.parameters??{}).map(([name,parameter]:[string,any])=><div key={name} data-testid={'primer-advice-'+operation+'-'+name}><strong>{name}</strong> <small>({String(parameter?.unit)}{Array.isArray(parameter?.values)?', one of: '+parameter.values.join(', '):''})</small><p>{String(parameter?.meaning??'')}</p></div>)}
  </details>)}
  {Object.entries(contract.rules??{}).length>0&&<details><summary>Couplings between settings</summary><ul>{Object.entries(contract.rules??{}).map(([name,rule]:[string,any])=><li key={name}><strong>{name}</strong>: {String(rule)}</li>)}</ul></details>}
  <details open><summary>Interpretation limits</summary><ul>{(contract.limits??[]).map((limit:string)=><li key={limit}>{limit}</li>)}</ul></details>
 </section>
}