import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { FastifyReply } from 'fastify';
import type { AppContext } from '../server.js';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { object, contentHash } from '../revisions/RecordRevisionService.js';
import { cellPreparationFacts } from './CellPreparationDraft.js';
import { compileMixturePreparation } from './MixturePreparationDraft.js';
import { deriveSimpleStoredComposition } from './composition.js';
import type { Concentration } from './concentration.js';
import { createMaterialPrepHandlers } from '../api/handlers/MaterialPrepHandlers.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string, label?: string) => ({kind:'record' as const,id,type,...(label?{label}:{})});

/** A staged adapter for the existing formulation owner. Physical stock is a
 * separate, explicitly attested instance; no inventory exists at compile. */
export async function stagePreparation(ctx: AppContext, actor: string, intent: Record<string,unknown>, now: () => string) {
  const validation=ctx.validator.validate(intent,BASE+'formulation-preparation-intent.schema.yaml');
  if(!validation.valid) throw new Error(validation.errors.map(e=>`${e.path}: ${e.message}`).join('; '));
  const policy=object(parse(readFileSync(new URL('../../../config/drafting/formulation-preparation.yaml',import.meta.url),'utf8')));
  const purpose=object(object(policy.purposes)[String(intent.purpose??policy.defaultPurpose)]);
  const compound=object(intent.compound), solvent=object(intent.solvent), preparation=object(intent.preparation);
  const suffix=contentHash({actor,requestId:intent.requestId}).slice(0,32).toUpperCase();
  const materialSpecId=`MSP-${suffix}`, recipeId=`RCP-${suffix}`, instanceRecordId=`MINST-${suffix}`, derivationId=`MDER-${suffix}`;
  const create = async (recordId:string,schemaId:string,payload:Record<string,unknown>) => {
    const result=await ctx.store.create({envelope:{recordId,schemaId,payload}});
    if(!result.success) throw new Error(result.error+' '+JSON.stringify(result.validation?.errors??result.lint?.violations??[]));
  };
  const ensureConcept = async (input: Record<string,unknown>, domain: unknown): Promise<string> => {
    let id=String(input.id);
    if(input.kind==='record') {
      const record=await ctx.store.get(id);
      if(!record || object(record.payload).kind!=='material')throw new Error('Select an existing material concept or an ontology term.');
      if(ctx.authorizationService && !await ctx.authorizationService.canAccess(actor,'read',record))throw new Error('The selected concept is not accessible.');
      return id;
    }
    const local=input.kind==='local';
    id=local ? `MAT-${suffix}` : `MAT-${contentHash({namespace:input.namespace,id:input.id}).slice(0,32)}`;
    const prior=await ctx.store.get(id);
    if(prior) {
      if(ctx.authorizationService && !await ctx.authorizationService.canAccess(actor,'read',prior))throw new Error('The selected concept is not accessible.');
      if(!local && (!Array.isArray(object(prior.payload).class) || !(object(prior.payload).class as unknown[]).some(item=>object(item).id===input.id && object(item).namespace===input.namespace)))throw new Error('The saved concept has a different ontology anchor.');
    } else await create(id,BASE+'material.schema.yaml',{kind:'material',id,name:input.label,domain,createdBy:actor,
      ...(local ? {synonyms:intent.synonyms ?? [],provenance:{source:'human',sourceCurie:`local:${id}`,sourceLabel:input.label,createdBy:actor,createdAt:now(),note:`Unanchored: ${String(input.unanchoredReason)}`}} : {class:[input]})});
    return id;
  };
  const culture=intent.cellCulture ? object(intent.cellCulture) : null;
  const cellPolicy=object(policy.biological);
  const biological=culture ? await cellPreparationFacts(ctx,actor,culture,now) : null;
  const cellId=culture ? await ensureConcept(compound,cellPolicy.materialDomain) : null;
  const mixtureIntent=cellId ? {...intent,mixtureConcept:ref(cellId,'material',String(compound.label))} : intent;
  const mixture=Array.isArray(intent.components) ? await compileMixturePreparation(ctx,actor,mixtureIntent,{...object(policy.mixture),...(culture?{conceptLabel:cellPolicy.conceptLabel,formulationKind:cellPolicy.formulationKind}:{})},ensureConcept) : null;
  const materialId=cellId ?? mixture?.materialId ?? await ensureConcept(compound,policy.materialDomain);
  if(solvent.kind==='record') {
    const record=await ctx.store.get(String(solvent.id));
    if(!record || object(record.payload).kind!=='material')throw new Error('Select a solvent concept or ontology term.');
    if(ctx.authorizationService && !await ctx.authorizationService.canAccess(actor,'read',record))throw new Error('The selected solvent is not accessible.');
  }
  // Existing owner timestamps become deterministic under the draft's clock.
  // The recipe/spec content and composition calculation remain owner-produced.
  const ownerStore=new Proxy(ctx.store,{get(target,key){
    if(key==='create')return async ({envelope}:{envelope:RecordEnvelope})=>{
      const payload=structuredClone(envelope.payload) as Record<string,unknown>;
      for(const field of ['createdAt','updatedAt'])if(field in payload)payload[field]=now();
      if(payload.provenance)payload.provenance={...object(payload.provenance),createdAt:now()};
      return target.create({envelope:{recordId:envelope.recordId,schemaId:envelope.schemaId,payload}});
    };
    return target[key as keyof RecordStore];
  }});
  const owner=createMaterialPrepHandlers(ownerStore).createFormulation;
  let status=200;
  const reply={status(code:number){status=code;return this;}} as FastifyReply;
  const outputSpec=mixture?.outputSpec ?? {materialRefId:materialId,formulationKind:policy.formulationKind,concentration:intent.concentration,solventRef:solvent,
    composition:deriveSimpleStoredComposition({materialRef:ref(materialId,'material',String(compound.label)),materialLabel:String(compound.label),
      concentration:intent.concentration as Concentration,solventRef:solvent as NonNullable<Parameters<typeof deriveSimpleStoredComposition>[0]['solventRef']>})};
  if(culture && mixture) {
    outputSpec.concentration=culture.density;
    outputSpec.composition=[...(outputSpec.composition ?? []),{component_ref:ref(materialId,'material',String(compound.label)),role:cellPolicy.cellRole,concentration:culture.density}];
  }
  const recipe=mixture?.recipe ?? {inputRoles:[{roleId:'active',roleType:policy.activeRole,materialRefId:materialId,required:true,targetContribution:intent.concentration},
    {roleId:'solvent',roleType:policy.solventRole,required:true,...(solvent.kind==='record'?{materialRefId:solvent.id}:{})}]};
  if(culture) Object.assign(recipe,{inputRoles:[...recipe.inputRoles,{roleId:String(cellPolicy.cellRole),roleType:cellPolicy.cellRole,materialRefId:materialId,required:true,measureMode:cellPolicy.measureMode,sourceState:cellPolicy.sourceState,targetContribution:culture.density}]});
  const result=await owner({body:{outputSpec:{...outputSpec,id:materialSpecId,name:intent.name},
    recipe:{...recipe,id:recipeId,name:intent.name,steps:[{order:1,instruction:String(preparation.notes??`Prepare ${String(intent.name)} according to the reviewed formulation.`),...(biological?{parameters:{...biological.conditions,...biological.state}}:{})}]}}} as unknown as Parameters<typeof owner>[0],reply);
  if('error' in result || status>=400)throw new Error('message' in result?String(result.message):'The formulation could not be compiled.');
  const spec=(await ctx.store.get(materialSpecId))!;
  const formulation=object(object(spec.payload).formulation);
  if(purpose.physical===false)return {materialId,materialSpecId,recipeId,purpose:intent.purpose,
    summary:`${String(purpose.label)}: ${String(intent.name)} · ${String(object(preparation.volume).value)} ${String(object(preparation.volume).unit)} · ${biological?.summary??mixture?.summary??`${String(compound.label)} in ${String(solvent.label)}`} · No physical stock or preparation attestation.`};
  await create(derivationId,BASE+'material-derivation.schema.yaml',{kind:'material-derivation',id:derivationId,name:String(intent.name)+' preparation',
    derivation_type:policy.derivationType,inputs:[],outputs:[ref(instanceRecordId,'material-instance')],
    conditions:{recipe_ref:ref(recipeId,'recipe'),prepared_by:actor,prepared_on:preparation.preparedOn,attested:true,...(biological?.conditions ?? {}),
      note:'Preparation attested by the scientist; physical input lots and measured input quantities were not supplied.'},
    ...(preparation.notes?{notes:preparation.notes}:{})});
  await create(instanceRecordId,BASE+'material-instance.schema.yaml',{kind:'material-instance',id:instanceRecordId,name:intent.name,
    material_ref:ref(materialId,'material',String(culture ? compound.label : mixture ? object(intent.mixtureConcept).label : compound.label)),material_spec_ref:ref(materialSpecId,'material-spec',String(intent.name)),
    derivation_ref:ref(derivationId,'material-derivation'),...(formulation.concentration ? {concentration:formulation.concentration} : {}),volume:preparation.volume,
    ...(biological?{biological_state:biological.state}:{}),prepared_on:preparation.preparedOn,status:policy.instanceStatus,createdBy:actor,
    ...(preparation.storageLocation?{storage:{location:preparation.storageLocation}}:{})});
  return {materialId,materialSpecId,recipeId,instanceRecordId,derivationId,
    summary:`${biological?biological.summary+' · ':''}${mixture ? mixture.summary : `${String(compound.label)} (${String(compound.id)}) in ${String(solvent.label)} (${String(solvent.id)}) · ${String(object(intent.concentration).value)} ${String(object(intent.concentration).unit)}`} · ${String(intent.name)} · ${String(object(preparation.volume).value)} ${String(object(preparation.volume).unit)} prepared ${String(preparation.preparedOn)}`};
}
