import type { AppContext } from '../server.js';
import { object, token } from '../revisions/RecordRevisionService.js';
import { protocolIdsOf,protocolRefsOf } from '../protocol/runProtocolList.js';
import {readRunProtocolView} from '../protocol/RunProtocolView.js';

/** Link an explicit source density to an attached protocol parameter. There
 * is no default cell line, measured density, passage or culture parent. */
export async function cellPreparationFacts(ctx: AppContext, actor:string, culture:Record<string,unknown>,now:()=>string=()=>new Date().toISOString()) {
  const run=await ctx.store.get(String(culture.runId));
  const protocol=await ctx.store.get(String(object(culture.protocolRef).id));
  if(!run||!protocol||!protocolIdsOf(object(run.payload)).includes(protocol.recordId))throw new Error('Attach the cell preparation protocol to the original run first.');
  if(ctx.authorizationService && (!await ctx.authorizationService.canAccess(actor,'read',run)||!await ctx.authorizationService.canAccess(actor,'read',protocol)))throw new Error('The preparation protocol is not accessible.');
  const ref=object(culture.protocolRef);
  if(object(protocol.payload).kind!==ref.type)throw new Error('The selected protocol reference has the wrong record type.');
  const method=await readRunProtocolView(ctx,actor,run.recordId,protocol.recordId);
  const selected=protocolRefsOf(object(run.payload)).find(item=>item.id===protocol.recordId);
  const boundRef={...ref,...(selected?.revisionRef?{revisionRef:selected.revisionRef}:{})};
  const parameters=object(method.protocol.payload).parameters;
  const parameter=Array.isArray(parameters)?parameters.find(entry=>object(entry).name===culture.densityParameter):null;
  if(!parameter)throw new Error('Select a density parameter declared by the attached protocol.');
  if(object(parameter).unit!==object(culture.density).unit)throw new Error('The density unit must match the protocol parameter.');
  return {
    state:{...object(culture.biologicalState),growth_mode:culture.growthMode,density_origin:culture.densityOrigin},
    conditions:{source_run_ref:{kind:'record',type:String(object(run.payload).kind),id:run.recordId},density_recorded_by:actor,density_recorded_at:now(),protocol_ref:boundRef,protocol_revision:token(method.localProtocol??method.protocol),density_parameter:culture.densityParameter,density_origin:culture.densityOrigin,density:culture.density},
    summary:`${object(culture.density).value} ${object(culture.density).unit} (${culture.densityOrigin}); ${object(protocol.payload).title} · ${culture.densityParameter}`,
  };
}
