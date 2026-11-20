import type { AppContext } from '../server.js';
import { object, token } from '../revisions/RecordRevisionService.js';
import { protocolIdsOf } from '../protocol/runProtocolList.js';

/** Link an explicit source density to an attached protocol parameter. There
 * is no default cell line, measured density, passage or culture parent. */
export async function cellPreparationFacts(ctx: AppContext, actor:string, culture:Record<string,unknown>) {
  const run=await ctx.store.get(String(culture.runId));
  const protocol=await ctx.store.get(String(object(culture.protocolRef).id));
  if(!run||!protocol||!protocolIdsOf(object(run.payload)).includes(protocol.recordId))throw new Error('Attach the cell preparation protocol to the original run first.');
  if(ctx.authorizationService && (!await ctx.authorizationService.canAccess(actor,'read',run)||!await ctx.authorizationService.canAccess(actor,'read',protocol)))throw new Error('The preparation protocol is not accessible.');
  const ref=object(culture.protocolRef);
  if(object(protocol.payload).kind!==ref.type)throw new Error('The selected protocol reference has the wrong record type.');
  const inherited=object(object(protocol.payload).inherits_from);
  const definition=inherited.id ? await ctx.store.get(String(inherited.id)) : protocol;
  if(!definition||ctx.authorizationService&&!await ctx.authorizationService.canAccess(actor,'read',definition))throw new Error('The preparation protocol definition is not accessible.');
  const parameters=object(definition?.payload).parameters;
  const parameter=Array.isArray(parameters)?parameters.find(entry=>object(entry).name===culture.densityParameter):null;
  if(!parameter)throw new Error('Select a density parameter declared by the attached protocol.');
  if(object(parameter).unit!==object(culture.density).unit)throw new Error('The density unit must match the protocol parameter.');
  return {
    state:{...object(culture.biologicalState),growth_mode:culture.growthMode,density_origin:culture.densityOrigin},
    conditions:{protocol_ref:ref,protocol_revision:token(protocol),density_parameter:culture.densityParameter,density_origin:culture.densityOrigin,density:culture.density},
    summary:`${object(culture.density).value} ${object(culture.density).unit} (${culture.densityOrigin}); ${object(protocol.payload).title} · ${culture.densityParameter}`,
  };
}
