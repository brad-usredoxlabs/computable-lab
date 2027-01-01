export function integrationFailure(error:string){
 const split=/SPLIT_OUTSIDE_PEAK[^\[]*\[([^\]]+)\]/.exec(error),times=split?.[1]?.split(',').map(Number).filter(Number.isFinite)??[]
 return {times,message:split?`Couldn’t apply the split${times.length===1?'':'s'} at ${times.join(', ')} min. With these settings, the declared time falls outside the detected peak windows. Adjust or remove the split, then re-integrate. This attempt produced no new peak table.`:'The integration could not complete. Inspect the saved attempt and its settings before running again.'}
}
export function GcIntegrationFailure({error,onAdjust,onRemove,onPrevious}:{error:string;onAdjust:()=>void;onRemove?:()=>void;onPrevious?:()=>void}){
 const failure=integrationFailure(error)
 return <section role="alert"><p>{failure.message}</p><button type="button" onClick={onAdjust}>Adjust integration settings</button>{onRemove&&failure.times.length>0&&<button type="button" onClick={onRemove}>Remove the refused split and re-integrate</button>}{onPrevious&&<button type="button" onClick={onPrevious}>Open previous successful integration</button>}<details><summary>Technical diagnostics</summary><pre>{error}</pre></details></section>
}
