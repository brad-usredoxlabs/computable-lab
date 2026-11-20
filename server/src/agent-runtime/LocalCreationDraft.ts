import {object} from '../revisions/RecordRevisionService.js';
import type {AppContext} from '../server.js';
import {nativeCreationPolicy} from './nativeCreationPolicy.js';
/** Native record creation stages the ordinary schema/ACL-governed write.
 * The server-assigned identity and declared semantic layer remain authoritative. */
export async function stageLocalCreation(ctx:AppContext,actor:string,intent:Record<string,unknown>){
 const schema='https://computable-lab.com/schema/computable-lab/';
 const checked=ctx.validator.validate(intent,schema+'workflow/local-creation-intent.schema.yaml');if(!checked.valid)throw new Error(checked.errors.map(e=>e.message).join('; '));
 const policy=nativeCreationPolicy(ctx,String(intent.owner)),kinds=object(policy.kinds),kind=String(intent.kind),definition=Object.hasOwn(kinds,kind)?object(kinds[kind]):null;
 if(!definition)throw new Error('This scientific record kind is not owned by this creation component.');
 if(definition.physical&&intent.attested!==true)throw new Error('Explicitly attest that this physical sample or equipment exists before saving it.');
 const payload:Record<string,unknown>={...object(intent.payload),id:intent.recordId,kind,createdBy:actor};
 if(object(intent.payload).id!==undefined&&object(intent.payload).id!==intent.recordId)throw new Error('The record identity belongs to the native creation attempt.');
 let materialId:string|undefined;
 if(definition.conceptPath){const reference=object(payload[String(definition.conceptPath)]),material=await ctx.store.get(String(reference.id));if(!material||object(material.payload).kind!=='material'||!await ctx.authorizationService.canAccess(actor,'read',material))throw new Error('Choose a readable saved material concept before creating its product or sample.');materialId=material.recordId}
 const result=await ctx.store.create({envelope:{recordId:String(intent.recordId),schemaId:String(definition.schema),payload}});if(!result.success)throw new Error(result.error+' '+JSON.stringify(result.validation?.errors??result.lint?.violations??[]));
 return {recordId:intent.recordId,recordKind:kind,[String(definition.output)]:intent.recordId,...(materialId?{materialId}:{}),summary:`${String(payload.name??payload.title??intent.recordId)} · ${kind} · ${definition.physical?'Explicit physical-existence attestation.':'Saved identity; no physical inventory attested.'}`};
}
