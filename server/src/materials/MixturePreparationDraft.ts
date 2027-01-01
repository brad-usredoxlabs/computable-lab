import { fileURLToPath } from 'node:url';
import type { AppContext } from '../server.js';
import { object } from '../revisions/RecordRevisionService.js';
import { computeFormulation, concentrationFromBase, parseStoredIngredientComposition } from './formulationMath.js';
import type { Concentration } from './concentration.js';
import { toStoredCompositionEntries } from './composition.js';
import { loadChainArithmeticPolicy, evaluateChainArithmetic } from '../chain/chainArithmetic.js';

type ConceptResolver = (input: Record<string, unknown>, domain: unknown) => Promise<string>;
/** Lower declared liquid contributions through the existing formulation math.
 * The owner still creates the formulation and recipe; all writes are staged. */
export async function compileMixturePreparation(ctx: AppContext, actor: string, intent: Record<string, unknown>, policy: Record<string, unknown>, ensureConcept: ConceptResolver) {
  const volume = object(object(intent.preparation).volume) as {value:number; unit:string};
  const arithmetic = loadChainArithmeticPolicy(fileURLToPath(new URL('../../../config/drafting/mixture-preparation-arithmetic.yaml', import.meta.url)));
  if (!arithmetic) throw new Error('The mixture volume reconciliation policy is unavailable.');
  const scales = arithmetic.scales();
  const totalScale = scales.get(volume.unit);
  if (!totalScale) throw new Error(`No volume conversion declared for ${volume.unit}.`);
  const totalVolumeScaled = volume.value * totalScale;
  const materialId = await ensureConcept(object(intent.mixtureConcept), policy.materialDomain);
  async function resolveComponent(component: Record<string, unknown>) {
    const input = object(component.ref);
    let componentRef = input;
    let source: Record<string, unknown>;
    let compositionSnapshot: ReturnType<typeof parseStoredIngredientComposition> | undefined;
    if (input.kind === 'ontology') {
      const id = await ensureConcept(input, policy.componentDomain);
      componentRef = {kind:'record',type:'material',id,label:input.label};
      source = {materialRefId:id};
    } else {
      const record = await ctx.store.get(String(input.id));
      if (!record) throw new Error(`The component ${String(input.label)} is unavailable.`);
      if (ctx.authorizationService && !await ctx.authorizationService.canAccess(actor,'read',record)) throw new Error('The selected component is not accessible.');
      const payload = object(record.payload);
      // The saved record, rather than the search label, establishes the layer.
      const sourceFields = object(policy.componentSourceFields);
      const field = sourceFields[String(payload.kind)];
      if (typeof field !== 'string') throw new Error('Select a material concept, vendor product or formulation as the component.');
      const bound = field === 'allowedMaterialSpecRefIds' ? [record.recordId] : record.recordId;
      source = {[field]:bound};
      if(Array.isArray(policy.expandCompositionForSourceFields) && policy.expandCompositionForSourceFields.includes(field)) compositionSnapshot=parseStoredIngredientComposition(object(payload.formulation).composition);
      componentRef = {kind:'record',type:payload.kind,id:record.recordId,label:payload.name ?? input.label};
    }
    const quantity = object(component.quantity) as {value:number; unit:string};
    let target: Concentration;
    if (quantity.unit === policy.fractionUnit) {
      target = {value:quantity.value,unit:String(policy.fractionUnit),basis:policy.fractionBasis as NonNullable<Concentration['basis']>};
    } else {
      const scale = scales.get(quantity.unit);
      if (!scale) throw new Error(`No volume conversion declared for ${quantity.unit}.`);
      target = concentrationFromBase(quantity.value * scale / totalVolumeScaled, {
        value:quantity.value,unit:String(policy.fractionUnit),basis:policy.fractionBasis as NonNullable<Concentration['basis']>,
      })!;
    }
    const savedConcept = input.kind === 'record' && componentRef.type === 'material' ? await ctx.store.get(String(input.id)) : null;
    const anchors = Array.isArray(object(savedConcept?.payload).class) ? (object(savedConcept?.payload).class as Record<string,unknown>[]).map(anchor=>anchor.id).join(', ') : '';
    return {componentRef, source, compositionSnapshot, evidence:input.kind === 'ontology' ? String(input.id) : anchors, role:String(component.role), target,
      quantity, isFraction:quantity.unit === policy.fractionUnit};
  }
  const inputs: Awaited<ReturnType<typeof resolveComponent>>[] = [];
  // Staging mutations are sequential, so review and accept produce the same plan order.
  for (const component of intent.components as Record<string,unknown>[]) inputs.push(await resolveComponent(component));
  const computed = computeFormulation({totalOutputQuantity:volume,ingredients:inputs.map(input => ({
    ref:input.componentRef as NonNullable<Parameters<typeof computeFormulation>[0]['ingredients'][number]['ref']>,
    roleType:input.role,measureMode:policy.measureMode as 'target_concentration',sourceState:policy.sourceState as 'liquid',
    targetContribution:input.target,...(input.compositionSnapshot?.length?{compositionSnapshot:input.compositionSnapshot}:{}),...(!input.isFraction ? {requiredAmount:input.quantity} : {}),
  }))});
  if (computed.warnings.length) throw new Error(computed.warnings.join(' '));
  const violations = evaluateChainArithmetic(arithmetic,{ingredients:computed.ingredients,volume});
  if (violations.length) throw new Error(violations.map(v=>v.message).join(' '));
  const composition = toStoredCompositionEntries(computed.outputComposition);
  return {materialId,
    outputSpec:{materialRefId:materialId,formulationKind:policy.formulationKind,concentration:null,composition},
    recipe:{batch:{defaultOutputQuantity:volume},inputRoles:inputs.map((input,index)=>({
      roleId:`component-${index+1}`,roleType:input.role,required:true,...input.source,
      measureMode:policy.measureMode,sourceState:policy.sourceState,targetContribution:input.target,
      requiredAmount:computed.ingredients[index]!.resolvedAmount,
    }))},
    summary:`${String(policy.conceptLabel)}: ${String(object(intent.mixtureConcept).label)} · ${object(intent.mixtureConcept).kind === 'local' ? `Unanchored: ${String(object(intent.mixtureConcept).unanchoredReason)}` : String(object(intent.mixtureConcept).id)}. ` + inputs.map((input,index)=>`${String(input.componentRef.label)} (${String(input.componentRef.id)}${input.evidence ? `; ${input.evidence}` : ''}) · ${input.target.value} ${input.target.unit} · ${computed.ingredients[index]!.resolvedAmount!.value} ${computed.ingredients[index]!.resolvedAmount!.unit}`).join('; '),
  };
}
