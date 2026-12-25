import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../store/types.js';
import { object, RecordRevisionService, token, type RevisionRef } from '../revisions/RecordRevisionService.js';
import {effectiveLocalMethod} from './LocalMethod.js';
import {publishedRevision,readPublishedMethod} from './ProtocolLibrary.js';
import { protocolRefsOf, withAttachedProtocol } from './runProtocolList.js';
import { reviewedWorkbench } from '../ingestion/ProtocolWorkbenchSave.js';

const attachmentPolicy = () => parse(readFileSync(new URL('../../../config/drafting/protocol-attachment.yaml', import.meta.url), 'utf8')) as { runKinds: string[]; protocolKinds: string[]; stepSources?: Record<string, string>;reviewAdapters:Record<string,{requiresWorkbench:boolean}>; referenceText?: {field:string; parentRefPath:string[]; parentRefKinds:string[]} };
async function read(ctx: AppContext, actor: string, id: string) {
  const record = await ctx.store.get(id);
  if (!record || !await ctx.authorizationService.canAccess(actor, 'read', record)) throw new Error('Protocol context is unavailable');
  return record;
}
async function attachedRefs(ctx: AppContext, actor: string, run: RecordEnvelope) {
  const payload = object(run.payload), direct = protocolRefsOf(payload);
  if (direct.length) return direct;
  const parent = object(payload.plannedRunRef).id;
  return typeof parent === 'string' ? protocolRefsOf(object((await read(ctx, actor, parent)).payload)) : [];
}
async function snapshot(ctx: AppContext, actor: string, id: string, pin?: RevisionRef) {
  const head = await read(ctx, actor, id);
  if (!pin) return head;
  const revision = await new RecordRevisionService(ctx.store).read(pin, id);
  if (!await ctx.authorizationService.canAccess(actor, 'read', revision)) throw new Error('Protocol revision is unavailable');
  return { ...head, payload: revision.payload.snapshot, meta: { ...(revision.payload.sourceToken ? { contentSha: revision.payload.sourceToken } : {}) } };
}

/** One authorized projection for run navigation. A pin always resolves through
 * the existing integrity-checking revision service, never a newer head. */
export async function readRunProtocolView(ctx: AppContext, actor: string, runId: string, protocolId: string) {
  const run = await read(ctx, actor, runId);
  const refs = await attachedRefs(ctx, actor, run);
  const ref = refs.find(entry => entry.id === protocolId);
  if (!ref) throw new Error('The selected protocol is not attached to this run');
  if (ref.revisionRef !== undefined && typeof object(ref.revisionRef).id !== 'string') throw new Error('The attached protocol revision is invalid');
  const pin = typeof object(ref.revisionRef).id === 'string' ? ref.revisionRef as RevisionRef : undefined;
  const method=await readProtocolMethod(ctx,actor,protocolId,pin);
  const parentRunId = object(object(run.payload).plannedRunRef).id;
  const bindings = object(run.payload).bindings ?? (typeof parentRunId === 'string' ? object((await read(ctx, actor, parentRunId)).payload).bindings : undefined) ?? {};
  return { runId, protocolId, ...method, ...(pin ? { revisionRef: pin } : {}), readOnly: !!pin||!!method.localProtocol, bindings };
}

/** Read an authorized immutable method before or after run attachment. */
export async function readProtocolMethod(ctx:AppContext,actor:string,protocolId:string,pin?:RevisionRef){
  let protocol = await snapshot(ctx, actor, protocolId, pin);
  const local=object(protocol.payload).kind==='local-protocol'?protocol:undefined;
  let protocolPin = pin;
  const policy = attachmentPolicy(), kind = String(object(protocol.payload).kind);
  if (!policy.protocolKinds.includes(kind)) throw new Error('The attached record is not a protocol');
  const sourceKey = policy.stepSources?.[kind];
  if (sourceKey) {
    const parent = object(object(protocol.payload)[sourceKey]);
    if (typeof parent.id !== 'string' || pin && typeof object(parent.revisionRef).id !== 'string') throw new Error('The pinned protocol needs a preserved parent revision');
    protocol = await snapshot(ctx, actor, parent.id, parent.revisionRef as RevisionRef | undefined);
    protocolPin = parent.revisionRef as RevisionRef | undefined;
  }
  let sourceContext: {recordId:string; revisionRef?:RevisionRef; text:string} | undefined;
  if (policy.referenceText) {
    const config = policy.referenceText;
    let source = protocol, sourcePin = protocolPin;
    let parent: unknown = protocol.payload;
    for (const key of config.parentRefPath) parent = object(parent)[key];
    if (!object(source.payload)[config.field] && config.parentRefKinds.includes(String(object(parent).kind)) && typeof object(parent).id === 'string') {
      const parentRef = object(parent);
      if (pin && typeof object(parentRef.revisionRef).id !== 'string') throw new Error('The pinned source protocol needs a preserved reference revision');
      sourcePin = parentRef.revisionRef as RevisionRef | undefined;
      source = await snapshot(ctx,actor,String(parentRef.id),sourcePin);
    }
    const text = object(source.payload)[config.field];
    if (typeof text === 'string' && text.trim()) sourceContext = {recordId:source.recordId,...(sourcePin?{revisionRef:sourcePin}:{}),text};
  }
  const effective=local?effectiveLocalMethod(object(protocol.payload),object(local.payload)):undefined;
  const materials=[];
  for(const substitution of effective?.substitutions??[]){const ref=substitution.material_ref;if(ref.kind!=='record'){materials.push({...substitution,label:ref.label??ref.id,material:{reference:ref}});continue}const record=await snapshot(ctx,actor,ref.id,ref.revisionRef as RevisionRef|undefined);const payload=object(record.payload);materials.push({...substitution,label:String(payload.name??payload.title??record.recordId),material:payload})}
  if(effective)protocol={...protocol,payload:effective.protocol};
  const procedures = [];
  const steps = object(protocol.payload).steps;
  for (const step of Array.isArray(steps) ? steps : []) {
    const ref = object(step.procedureRef);
    if (!ref.id) continue;
    if (ref.type !== 'protocol' || typeof ref.id !== 'string' || !object(ref.revisionRef).id)
      throw new Error('A referenced procedure needs a saved revision.');
    const child = await snapshot(ctx, actor, ref.id, ref.revisionRef as RevisionRef);
    const data = object(child.payload);
    if (data.kind !== 'protocol' || !Array.isArray(data.steps)) throw new Error('Referenced procedure unavailable.');
    procedures.push({parentStepId:String(step.stepId), recordId:ref.id, revisionRef:ref.revisionRef as RevisionRef,
      title:String(data.title), steps:data.steps.map(item=>({stepId:String(item.stepId),label:String(item.label),ordinal:Number(item.ordinal)}))});
  }
  return {protocol,...(procedures.length?{procedures}:{}),...(sourceContext?{sourceContext}:{}),...(local?{localProtocol:local,localMethod:{...effective,rationale:String(object(object(local.payload).method).rationale??''),materials}}:{})};
}

/** Resolve a typed run-tab request against existing attachment and save
 * receipts. The supplied store is the shared staging capability boundary. */
export async function stageRunProtocolSelection(ctx: AppContext, actor: string, run: RecordEnvelope, selection: Record<string, unknown>) {
  const policy = attachmentPolicy();
  if (!policy.runKinds.includes(String(object(run.payload).kind))) throw new Error('Protocol selection requires a run');
  await read(ctx, actor, run.recordId);
  let id = typeof selection.recordId === 'string' ? selection.recordId : undefined;
  let pin: RevisionRef | undefined;
  let sourceProcedureId:string|undefined;
  let localMethodId:string|undefined;
  if (typeof selection.savedReviewId === 'string') {
    const saved = object((await read(ctx, actor, selection.savedReviewId)).payload), input = object(saved.input);
    if (saved.kind !== 'form-draft' || saved.actor !== actor || saved.status !== 'accepted' || !Object.hasOwn(policy.reviewAdapters,String(input.adapter)) || object(input.intent).runId !== run.recordId) throw new Error('Save and accept this procedure before handing it to the run');
    const current = policy.reviewAdapters[String(input.adapter)]?.requiresWorkbench?await reviewedWorkbench(ctx, actor, run.recordId):null;
    if (current&&(current.stale || current.token !== object(input.intent).workbenchToken)) throw new Error('Source workbench changed. Reload and review the saved procedure');
    const result = object(object(saved.compiled).result);
    sourceProcedureId=typeof result.procedureId==='string'?result.procedureId:undefined;
    localMethodId=typeof result.localProtocolId==='string'?result.localProtocolId:undefined;
    id=localMethodId??sourceProcedureId;
    pin=(localMethodId?result.localProtocolRevisionRef:result.procedureRevisionRef) as RevisionRef|undefined;
    if (!id || !pin?.id) throw new Error('The accepted procedure has no immutable revision');
    await snapshot(ctx, actor, id, pin);
  }
  if (!id) throw new Error('Choose an attached protocol or an accepted source review');
  if(!pin&&selection.attach===true&&object((await read(ctx,actor,id)).payload).publication){
    pin=await publishedRevision(ctx,actor,id);await readPublishedMethod(ctx,actor,id,pin);
  }
  const refs = await attachedRefs(ctx, actor, run), existing = refs.find(ref => ref.id === id);
  if (existing && pin && object(existing.revisionRef).id !== pin.id) throw new Error('The attached protocol names another revision. Review the run');
  let attached = false;
  if (!existing) {
    if (!pin || selection.attach !== true) throw new Error('This protocol is not attached. Request attachment of its accepted source review');
    const procedure = await snapshot(ctx, actor, id, pin);
    const base = protocolRefsOf(object(run.payload)).length ? object(run.payload) : { ...object(run.payload), localProtocolRefs: refs };
    const updated = withAttachedProtocol(base, { kind: 'record', type: String(object(procedure.payload).kind), id, label: String(object(procedure.payload).title ?? id), revisionRef: pin });
    const result = await ctx.store.update({ envelope: { ...run, payload: updated }, ...(token(run) ? { expectedSha: token(run)! } : {}), actor });
    if (!result.success) throw new Error(result.error ?? 'Attachment failed validation');
    attached = true;
  }
  const view = await readRunProtocolView(ctx, actor, run.recordId, id), payload = object(view.protocol.payload);
  if(object(view.localProtocol?.payload).publication&&view.revisionRef)await readPublishedMethod(ctx,actor,id,view.revisionRef);
  const selected=object((await snapshot(ctx,actor,id,pin)).payload);
  if(selected.kind==='local-protocol'){localMethodId??=id;sourceProcedureId??=String(object(selected.inherits_from).id)}
  return { activeProtocolId: id, sourceProcedureId:sourceProcedureId??id,...(localMethodId?{localMethodId}:{}), summary: `${attached ? 'Attach and select' : 'Select'} ${String(payload.title ?? id)} (${Array.isArray(payload.steps) ? payload.steps.length : 0} steps${view.revisionRef ? ', saved revision' : ''}) in ${String(object(run.payload).title ?? run.recordId)}.`, attached, revisionRef: view.revisionRef };
}
