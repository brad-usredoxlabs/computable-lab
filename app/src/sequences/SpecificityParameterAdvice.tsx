/** Per-parameter meaning, coupling and limit text for the bounded specificity
 * checks, sourced from the versioned engine-semantics contract published by
 * the native owner (`source().engineContract`). This surface never invents
 * meanings: when the contract is unavailable it says so explicitly instead of
 * substituting prose of its own. */
const checkKinds:Array<[string,string]>=[['blastn','blastn'],['pcr','virtual-pcr']]
export function SpecificityParameterAdvice({contract}:{contract:Record<string,any>|null|undefined}){
 if(!contract||typeof contract!=='object'||!contract.operations)return <p role="status" data-testid="specificity-parameter-advice">Parameter semantics unavailable: the versioned engine-semantics contract did not load. Settings remain editable; no parameter meanings are implied.</p>
 return <section aria-label="Parameter meanings from the engine-semantics contract" data-testid="specificity-parameter-advice">
  <p>Meanings, couplings and limits come from the versioned specificity engine-semantics contract (v{String(contract.version)}). They describe what each setting does; they are not the result of any run.</p>
  {checkKinds.map(([kind,operation])=>{const declared=contract.operations[operation];if(!declared)return null;
   return <details key={kind} open><summary>{kind==='blastn'?'BLASTn settings':'Virtual PCR settings'}</summary>
    {Object.entries(declared.parameters??{}).map(([name,parameter]:[string,any])=><div key={name} data-testid={'specificity-advice-'+kind+'-'+name}><strong>{name}</strong> <small>({String(parameter?.unit)}{Array.isArray(parameter?.values)?', one of: '+parameter.values.join(', '):''})</small><p>{String(parameter?.meaning??'')}</p></div>)}
   </details>})}
  {Object.entries(contract.rules??{}).length>0&&<details><summary>Couplings between settings</summary><ul>{Object.entries(contract.rules??{}).map(([name,rule]:[string,any])=><li key={name}><strong>{name}</strong>: {String(rule)}</li>)}</ul></details>}
  <details open><summary>Interpretation limits</summary><ul>{(contract.limits??[]).map((limit:string)=><li key={limit}>{limit}</li>)}</ul></details>
 </section>
}
