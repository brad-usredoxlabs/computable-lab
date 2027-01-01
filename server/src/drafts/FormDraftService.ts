import { recordOperationRequest, transactionHttpStatus } from '../transactions/recordOperation.js';
import { transactionRequestSchema, durabilitySatisfied, type TransactionRequest, type TransactionResult } from '../transactions/contract.js';
import { readSettlement, acknowledgeSettlement } from './AcceptanceSettlement.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../store/types.js';
import { contentHash, object, token, withRecordLock, RecordRevisionService } from '../revisions/RecordRevisionService.js';
import { draftAdapters } from './adapters.js';
import { CompilerKernel } from '../compiler/CompilerKernel.js';
import type { CompilationResult, CompilerDiagnostic } from '../compiler/types.js';
import { PassRegistry } from '../compiler/pipeline/PassRegistry.js';
import { loadPipeline } from '../compiler/pipeline/PipelineLoader.js';
import { runPipeline, type PassStatusEntry } from '../compiler/pipeline/PipelineRunner.js';
import { DEFAULT_CONFIG as DEFAULT_APP_CONFIG } from '../config/types.js';
import { stagingStore } from './StagingStore.js';
import { resumeAfterMaterialCreation } from '../compiler/journey/nounCreateResume.js';
import { loadJourneyDocument, journeyRefFromDocument } from '../compiler/journey/journeyDeclarationDoors.js';
import { restoreCheckpoint } from '../compiler/journey/checkpointRestoreCheck.js';
import { PendingIntentStore } from '../ai-threads/PendingIntentStore.js';
import {currentAction, nativeActionLinkage, withNativeLinkage, stageActionTransaction, settleActionTransaction, type NativeActionLinkage} from '../provenance/ActionContext.js';
import {recordDecision} from '../transactions/recordOperation.js';

export class DraftError extends Error {constructor(message:string,public status=422,public transaction?:TransactionResult){super(message)}}

const schemaId = 'https://computable-lab.com/schema/computable-lab/form-draft.schema.yaml';
const pipelinePath = fileURLToPath(new URL('../../../schema/registry/compile-pipelines/form-draft-compile.yaml', import.meta.url));
interface AdapterSpec { domain: string; operations: string[]; projection: Record<string,string>; humanReviewedCreate?: boolean; allowUpdates?: boolean; captureRevisionsOnUpdate?:boolean; sourceListingLimit?: number }
interface DraftInput { reuse?:{recordId:string;revision:string}; adapter: string; intent: Record<string,unknown>; taskOwner?:{conversationId:string;taskId:string}; userRequest?: string; target?: { recordId: string; contentHash?: string; expectedSha?:string } }
interface DraftRecord {
  kind: 'form-draft'; id: string; actor: string; revision: number; createdAt: string;
  status: 'review'|'incomplete'|'accepted'|'rejected'; input: DraftInput; compiled: CompiledDraft;
  acceptance?: {version:1;request:TransactionRequest};
  actionProvenance?: NativeActionLinkage;
}
export interface CompiledDraft extends CompilationResult {
  draftId: string; revision: number; reviewHash: string; canAccept: boolean;
  projection: Record<string,unknown>; writes: RecordEnvelope[]; reads: Record<string,string>;
  result: Record<string,unknown>; trace: PassStatusEntry[];
  updates?: RecordEnvelope[];
}
const adapters = () => (parse(readFileSync(new URL('../../../config/drafting/adapters.yaml', import.meta.url),'utf8')) as {adapters:Record<string,AdapterSpec>}).adapters;

export class FormDraftService {
  // The accept clock (architect ruling MATRESRECV D1/D2, item A.3): passed
  // to an adapter's onAccept hook as ONE value per accept, so an accept-time
  // stamp (attestedAt) is the acceptance time, not a compile artifact. The
  // injectable-clock precedent is lab-sync/outbound/mint.ts:38. The default
  // preserves today's behavior byte-for-byte for every adapter WITHOUT the
  // hook (no adapter without onAccept ever reads this clock).
  constructor(private ctx: AppContext, private actor: string, private clock: () => string = () => new Date().toISOString(),
    private readonly insertGuard?: (input:DraftInput, compiled:CompiledDraft)=>Promise<void>) {}
  private async authorizedRead(id:string,snapshot?:AclSnapshot) {
    const record=await this.ctx.store.get(id);
    if(!record)throw new DraftError(`Source ${id} changed or was removed.`,409);
    if(!await this.canReadSource(record,snapshot))throw new DraftError('Record access denied.',403);
    return record;
  }
  private async canReadSource(record:RecordEnvelope,snapshot?:AclSnapshot) {
    // Immutable snapshots inherit their canonical source's read authority,
    // matching the native sequence owner at compile and acceptance alike.
    const source=object(record.payload).kind==='record-revision'?await this.ctx.store.get(String(object(record.payload).sourceRecordId)):record;
    return Boolean(source)&&(!this.ctx.authorizationService||await this.ctx.authorizationService.canAccess(this.actor,'read',source!,snapshot));
  }
  private async read(id: string) {
    const env = await this.ctx.store.get(id);
    if (!env || object(env.payload).kind !== 'form-draft') throw new DraftError('Draft not found.',404);
    const draft = env.payload as DraftRecord;
    if (draft.actor !== this.actor) throw new DraftError('Draft access is restricted to its actor.',403);
    return {env,draft};
  }
  private async persist(draft: DraftRecord, previous?: RecordEnvelope) {
    const work=async()=>{
    const envelope = {recordId:draft.id,schemaId,payload:draft};
    const result = previous
      ? await this.ctx.store.update({envelope, ...(token(previous)?{expectedSha:token(previous)!}:{}),actor:this.actor})
      : await this.ctx.store.create({envelope,actor:this.actor});
    if (!result.success) throw new DraftError(result.error ?? 'Could not save draft history.',409);
    if(this.ctx.authorizationService && !await this.ctx.authorizationService.ensureOwnerPolicy(envelope,this.actor))throw new DraftError('Could not preserve draft access policy.',503);
    if(draft.status==='review')await this.ctx.actionProvenance?.recordCompiled(envelope);
    };
    if(currentAction()&&!this.ctx.store.activeTransaction?.())return recordDecision(this.ctx.store,{actorId:this.actor,operationId:'native-draft/history/'+draft.id+'/'+draft.revision+'/'+draft.status,input:{draftId:draft.id,revision:draft.revision,status:draft.status,reviewHash:draft.compiled.reviewHash},message:'Retain native draft history'},work);
    return work();
  }
  private validate(raw:unknown, action:'compile'|'accept') {
    const result=this.ctx.validator.validate(raw,`https://computable-lab.com/schema/computable-lab/form-draft-request.schema.yaml#/$defs/${action}`);
    if(!result.valid)throw new DraftError(result.errors?.map(e=>`${e.path}: ${e.message}`).join('; ')??'Invalid draft request.');
  }
  async compile(raw: unknown, idempotencyScope?: string): Promise<CompiledDraft> {
    const provenance=this.ctx.actionProvenance,work=()=>this.compileCaptured(raw,idempotencyScope);
    if(!provenance?.admits('native-drafts'))return work();
    const body=object(raw),owner=object(body.taskOwner);
    return provenance.withOperation(this.actor,{component:'native-drafts',operation:'compile',key:idempotencyScope??contentHash(raw),values:body,...(owner.conversationId&&owner.taskId?{binding:'task/'+owner.conversationId+'/'+owner.taskId}:{})},async()=>{
      const result=await work();await provenance.bindCurrent('draft/'+result.draftId+'/'+result.revision);await provenance.bindResult(result.result);return result;
    });
  }
  private async compileCaptured(raw: unknown, idempotencyScope?: string): Promise<CompiledDraft> {
    this.validate(raw,'compile');
    const body = object(raw);
    if (body.adapter === 'cll-record-change' && !idempotencyScope?.startsWith('cll/'))
      throw new DraftError('Prepare this change through CLL review.',403);
    const adapter = adapters()[String(body.adapter)];
    if (!adapter || !draftAdapters[String(body.adapter)]) throw new DraftError('Unknown form draft adapter.');
    const intent = object(body.intent);
    if(body.taskOwner){const {validateTaskOwner}=await import('../agent-runtime/WorkspaceTaskEntry.js');await validateTaskOwner(this.ctx,this.actor,body.taskOwner);}
    if (!adapter.operations.includes(String(intent.operation))) throw new DraftError('This operation is not registered for form authoring.');
    const {nativeTaskDraftId}=await import('./NativeDraftTask.js');
    const nativeId=idempotencyScope?'DRAFT-'+contentHash([this.actor,'native-interaction',idempotencyScope]).slice(0,32):await nativeTaskDraftId(this.ctx,this.actor,{adapter:String(body.adapter),intent,...(body.taskOwner?{taskOwner:body.taskOwner as NonNullable<DraftInput['taskOwner']>}: {})});
    const id = typeof body.draftId === 'string' ? body.draftId : nativeId??`DRAFT-${randomUUID()}`;
    return withRecordLock(this.ctx.store,id,async()=>{
      const existing=nativeId&&!body.draftId?await this.ctx.store.get(id):null;
      const prior=body.draftId||existing?await this.read(id):undefined;
      if(prior&&!body.draftId&&nativeId){if(prior.draft.status==='review'){const {bindNativeDraftTask}=await import('./NativeDraftTask.js');await bindNativeDraftTask(this.ctx,this.actor,prior.draft)}return prior.draft.compiled;}
      if (prior && (prior.draft.revision !== body.revision || prior.draft.status !== 'review')) throw new DraftError('Draft changed or is already being saved. Review the current draft.',409);
      const target = object(body.target);
      const input: DraftInput = {adapter:String(body.adapter),intent:structuredClone(intent),
        ...(body.taskOwner?{taskOwner:structuredClone(body.taskOwner) as NonNullable<DraftInput['taskOwner']>}:{}),
        ...(typeof body.userRequest==='string'?{userRequest:body.userRequest}:{}),
        ...(typeof target.recordId==='string'?{target:{recordId:target.recordId,...(typeof target.contentHash==='string'?{contentHash:target.contentHash}:{}),...(typeof target.expectedSha==='string'?{expectedSha:target.expectedSha}:{})}}:{})};
      if (String(prior?.draft.input.intent.requestId).startsWith('cll-insert/'))
        throw new DraftError('Prepare a new CLL review to revise this proposal.',409);
      if(prior && prior.draft.input.adapter!==input.adapter)throw new DraftError('Draft adapter changed. Start a new review.',409);
      if(prior && prior.draft.input.target?.recordId !== input.target?.recordId) throw new DraftError('Draft target changed. Start a new draft.',409);
      if(prior && contentHash(prior.draft.input.taskOwner)!==contentHash(input.taskOwner))throw new DraftError('Draft task owner changed. Start a new draft.',409);
      if(prior?.draft.input.target && input.target)input.target=prior.draft.input.target;
      const linkage=nativeActionLinkage();
      const draft = {kind:'form-draft' as const,id,actor:this.actor,revision:(prior?.draft.revision??0)+1,createdAt:prior?.draft.createdAt??new Date().toISOString(),status:'review' as const,input,...(linkage?{actionProvenance:linkage}:{})};
      const compiled = await this.evaluate(draft,adapter);
      if(input.target && !input.target.contentHash && compiled.reads[input.target.recordId])input.target.contentHash=compiled.reads[input.target.recordId]!;
      await this.persist({...draft,compiled},prior?.env);
      const {bindNativeDraftTask}=await import('./NativeDraftTask.js');await bindNativeDraftTask(this.ctx,this.actor,{...draft,compiled});
      return compiled;
    });
  }
  private async evaluate(draft: Omit<DraftRecord,'compiled'> & {compiled?:CompiledDraft}, adapter: AdapterSpec, hidden: Set<string> = new Set(), baselines = new Map<string, RecordEnvelope>()): Promise<CompiledDraft> {
    return withNativeLinkage(draft.actionProvenance,()=>this.evaluateCaptured(draft,adapter,hidden,baselines));
  }
  private async evaluateCaptured(draft: Omit<DraftRecord,'compiled'> & {compiled?:CompiledDraft}, adapter: AdapterSpec, hidden: Set<string>, baselines: Map<string,RecordEnvelope>): Promise<CompiledDraft> {
    // One fresh authority snapshot per evaluation, including acceptance re-evaluation.
    // Native source discovery must not reparse the entire ACL collection for every reference.
    const aclSnapshot=await this.ctx.authorizationService?.buildAclSnapshot?.();
    const stage = stagingStore(this.ctx.store,hidden, { allowUpdates: adapter.allowUpdates === true, baselines,
      ...(draft.status==='incomplete'?{ancestorPins:new Map((draft.compiled?.writes??[]).filter(write=>object(write.payload).kind==='record-revision'&&typeof object(write.payload).gitCommit==='string'&&typeof object(write.payload).sourceToken==='string').map(write=>{const p=object(write.payload);return [String(p.sourceRecordId),{commit:String(p.gitCommit),token:String(p.sourceToken)}]}))}:{}),
      ...(adapter.sourceListingLimit === undefined ? {} : { sourceListingLimit: adapter.sourceListingLimit }),
      canReadSource: record => this.canReadSource(record,aclSnapshot),
      canWrite: record => this.ctx.authorizationService ? this.ctx.authorizationService.canAccess(this.actor, 'write', record,aclSnapshot) : Promise.resolve(false),
    });
    // Authoring stages validated writes; updates require an explicit adapter capability.
    // Only staged records get owner access; canonical reads use the ordinary authorization service.
    const context: AppContext = {...this.ctx,store:new Proxy(this.ctx.store,{
      get:(_target,key)=>{
        // Capability probes are safe during compilation; publication methods remain unavailable.
        if(key==='preparingRecords')return ()=>true;
        if(key==='activeTransaction')return ()=>undefined;
        if(key==='operationActor')return ()=>this.actor;
        if(key==='transactionRequest'||key==='serviceIdentity')return undefined;
        if(key in stage.store)return stage.store[key as keyof typeof stage.store];
        throw new Error(`Store capability ${String(key)} is unavailable during compilation.`);
      },
    }),...(this.ctx.authorizationService?{authorizationService:new Proxy(this.ctx.authorizationService,{
      get:(_target,key)=>{
        if(key==='buildAclSnapshot')return async()=>aclSnapshot;
        if(key==='canAccess')return async(actor:string,action:Parameters<AppContext['authorizationService']['canAccess']>[1],record:RecordEnvelope)=>stage.owns(record)||this.ctx.authorizationService.canAccess(actor,action,record,aclSnapshot);
        if(key==='ensureOwnerPolicy')return async()=>null;
        throw new Error(`Authorization capability ${String(key)} is unavailable during compilation.`);
      },
    })}:{})};
    const authoring = draftAdapters[draft.input.adapter]!;
    // QMS7-7 FIX-2 (architect RULING OPTION A): the staged-create
    // classification is DECLARED DATA, read from the adapter's own block in
    // config/drafting/adapters.yaml — the same per-call `adapters()` load that
    // supplies domain/operations/projection (the landing.tabKind precedent,
    // FIX1). A block declaring humanReviewedCreate:true binds its staged
    // creates as human-reviewed: the kernel's new-record -> auto-create
    // default (the machine-deposition class allowAutoCreate:deny exists to
    // stop) is withheld ONLY for that adapter's staged writes, because nothing
    // is durable until a human clicks Accept and the accept loop re-runs the
    // full policy evaluation. Unflagged adapters keep 'new-record' ->
    // auto-create exactly as before; no spec name and no adapter-name branch
    // participates in the decision.
    const stagedResolution = adapter.humanReviewedCreate === true ? 'human-reviewed-create' as const : 'new-record' as const;
    const diagnostics: CompilerDiagnostic[] = [];
    let result: Record<string,unknown> = {};
    const intent = structuredClone(draft.input.intent);
    // Request IDs originate at the compiler, never from an untrusted model.
    intent.requestId = `${draft.id}-${draft.revision}`;
    let compilation: CompilationResult;
    const registry = new PassRegistry();
    registry.register({id:'stage_authoring',family:'normalize',run:async()=>{
      try {
        const fidelity = authoring.checkRequest?.(intent, draft.input.userRequest) ?? [];
        if(fidelity.length)throw new DraftError(fidelity.map(d=>`${d.path}: ${d.message}`).join('; '));
        if(draft.input.target){
          const observed = await this.authorizedRead(draft.input.target.recordId,aclSnapshot);
          const target = baselines.get(draft.input.target.recordId) ?? observed;
          if(draft.input.target.expectedSha&&token(target)!==draft.input.target.expectedSha)throw new DraftError('Source changed. Reload and review the draft.',409);
          if(draft.input.target.contentHash && contentHash(target.payload)!==draft.input.target.contentHash) throw new DraftError('Source changed. Reload and review the draft.',409);
        }
        result = await authoring.stage(context,this.actor,intent,draft.input.target?.recordId,()=>draft.createdAt);
      } catch(error) {
        diagnostics.push({code:'DRAFT_INVALID',stage:'normalize',severity:'error',outcome:'needs-missing-fact',message:(error as Error).message});
      }
      return {ok:true,output:{intent}};
    }});
    registry.register({id:'evaluate_draft',family:'validate',run:()=>{
      const bundleId = this.ctx.appConfig?.lab?.policyBundleId ?? DEFAULT_APP_CONFIG.lab?.policyBundleId ?? 'POL-SANDBOX';
      const bundle = this.ctx.policyBundleService?.getBundle(bundleId);
      if(!bundle) diagnostics.push({code:'DRAFT_POLICY_MISSING',stage:'policy',severity:'error',outcome:'policy-blocked',message:`Policy bundle ${bundleId} is unavailable.`});
      const scope = {organizationId:bundleId};
      compilation = new CompilerKernel().evaluateRequest({
        normalizedIntent:{domain:adapter.domain,intentId:draft.id,version:'1',summary:'Review native form authoring',payload:intent,requiredFacts:[]},
        candidateBindings:[...stage.writes.values()].map(w=>({bindingId:w.recordId,slot:w.recordId,candidateType:String(object(w.payload).kind),candidateId:w.recordId,resolution:stage.updates.has(w.recordId)?'exact':stagedResolution,payload:w.payload,provenance:[{kind:'user-input',id:draft.id}]})),
        plan:{planId:`${draft.id}-${draft.revision}`,steps:[...stage.writes.values()],requiresOperator:true},
        policyProfiles:bundle?[{id:bundle.id,scope:'organization',scopeId:bundleId,settings:bundle.settings}]:[],activeScope:scope,diagnostics,
        provenance:{actor:this.actor,sources:[...stage.reads.keys()].map(id=>({kind:'record',id}))},
      });
      return {ok:true,output:compilation};
    }});
    let projection: Record<string,unknown> = {};
    registry.register({id:'project_form',family:'project',run:()=>{
      projection = Object.fromEntries(Object.entries(adapter.projection).filter(([,key])=>intent[key]!==undefined).map(([field,key])=>[field,intent[key]]));
      projection = authoring.project(projection,[...stage.writes.values()]);
      return {ok:true,output:projection};
    }});
    const pipeline = await runPipeline(loadPipeline(pipelinePath),registry,{intent});
    if(!pipeline.ok || !compilation!) throw new DraftError(pipeline.diagnostics.map(x=>x.message).join('; ')||'Draft compilation failed.');
    const canAccept = compilation!.diagnostics.every(d=>d.severity!=='error' && !['policy-blocked','execution-blocked','needs-missing-fact'].includes(d.outcome))
      && compilation!.policy.decisions.every(d=>d.disposition==='allowed');
    const updates = stage.updates.size ? { updates: [...stage.updates.values()] } : {};
    const stable = {intent,projection,writes:[...stage.writes.values()],reads:Object.fromEntries(stage.reads),policy:compilation!.policy,result,diagnostics:compilation!.diagnostics,...updates};
    // Review identity excludes the git/infrastructure envelope: meta carries
    // commit SHAs and the capture stamp re-mints per compile, so neither is a
    // scientific review input (source content is pinned by `reads`).
    const reviewRecord=(record:RecordEnvelope)=>{const copy=structuredClone(record);delete copy.meta;if(object(copy.payload).kind==='record-revision')delete (copy.payload as Record<string,unknown>).createdAt;return copy;};
    const reviewIdentity={...stable,...(draft.input.adapter==='cll-record-change'?{evidence:draft.input.userRequest}:{}),writes:stable.writes.map(reviewRecord),...(stable.updates?{updates:stable.updates.map(reviewRecord)}:{})};
    return {...compilation!,draftId:draft.id,revision:draft.revision,reviewHash:contentHash(reviewIdentity),canAccept,projection,writes:stable.writes,reads:stable.reads,result,trace:pipeline.pass_statuses,...updates};
  }
  async accept(raw: unknown): Promise<Record<string,unknown>> {
    const provenance=this.ctx.actionProvenance,work=()=>this.acceptCaptured(raw);
    if(!provenance?.admits('native-drafts'))return work();
    this.validate(raw,'accept');
    const body=object(raw);await this.read(String(body.draftId));
    return provenance.withOperation(this.actor,{component:'native-drafts',operation:'accept',key:contentHash(raw),values:body,sourceBinding:'draft/'+body.draftId+'/'+body.revision},work);
  }
  private async acceptCaptured(raw: unknown): Promise<Record<string,unknown>> {
    this.validate(raw,'accept');
    const body = object(raw), id = String(body.draftId);
    return withRecordLock(this.ctx.store,id,async()=>{
      const {draft,env} = await this.read(id);
      if (draft.revision !== body.revision || draft.compiled.reviewHash !== body.reviewHash)
        throw new DraftError('Draft changed. Review the current revision before accepting.',409);
      if (draft.status === 'rejected') throw new DraftError('This review was rejected. Compile a new review before accepting.',409);
      if (draft.status === 'accepted') return this.acceptedResult(draft,await this.recoverAcceptance(draft,env));
      let request:TransactionRequest;
      try { request = await this.acceptRequest(draft); }
      catch (error) { throw new DraftError((error as Error).message,503); }
      let preparationError:unknown;
      const outcome = await this.ctx.store.transaction!(request,async()=>{
        try { const saved=await this.stageAcceptance(raw,request);if(currentAction())await stageActionTransaction(this.ctx.store,request);return saved; }
        catch (error) { preparationError = error; throw error; }
      });
      if(currentAction()&&outcome.status!=='staged'&&outcome.status!=='unchanged'){
        try {await settleActionTransaction(request,outcome);}catch(error){if(outcome.status==='committed'||outcome.status==='outcome-unknown')throw new DraftError('The save is durable; action history acknowledgement needs recovery.',503,outcome);throw error;}
      }
      if (outcome.status === 'not-committed') {
        if (preparationError instanceof DraftError) throw new DraftError(preparationError.message,preparationError.status,outcome);
        throw new DraftError('No changes were published. '+outcome.error.message,transactionHttpStatus(outcome),outcome);
      }
      if (outcome.status === 'outcome-unknown')
        throw new DraftError('The save outcome is not confirmed. Retry this acceptance to recover the original operation.',503,outcome);
      if (outcome.status !== 'committed') throw new DraftError('Native acceptance must publish its accepted draft status in the outer transaction.',503);
      const saved = outcome.value ?? (await this.read(id)).draft;
      // The transaction committed but the save did not finish (the owner-policy
      // step failed after a scientific write landed): the landed write is
      // durable and the draft is 'incomplete' — surface the INCOMPLETE-save
      // contract so the scientist retries Accept to finish the same draft.
      if (saved.status !== 'accepted')
        throw new DraftError('Save incomplete; retry Accept and save to finish the same draft. Could not preserve access policy for a saved record.',503,outcome);
      return this.acceptedResult(saved,outcome);
    });
  }

  private acceptRequest(draft:DraftRecord) {
    // A retry of an interrupted save ('incomplete') must NOT replay the partial
    // acceptance's committed receipt: the resume has to re-run the source-drift
    // and idempotence checks, so it gets a fresh transaction identity. The
    // request fingerprint still binds actor+draft+revision+review.
    const suffix = draft.status === 'incomplete' ? '/resume' : '';
    return recordOperationRequest(this.ctx,{
      actorId:this.actor, operationId:`native-accept/${draft.id}/${draft.revision}${suffix}`,
      input:{draftId:draft.id, revision:draft.revision, reviewHash:draft.compiled.reviewHash},
      message:`Accept draft ${draft.id}`,
    });
  }

  private async recoverAcceptance(draft:DraftRecord, env?:RecordEnvelope):Promise<Extract<TransactionResult,{status:'committed'}>|undefined> {
    if (!draft.acceptance) return; // Previously completed legacy reviews have no transaction marker.
    const request = transactionRequestSchema.parse(draft.acceptance.request);
    const fingerprint = contentHash({input:{draftId:draft.id, revision:draft.revision, reviewHash:draft.compiled.reviewHash}, durability:request.durability});
    const base = `native-accept/${draft.id}/${draft.revision}`;
    if (request.actorId !== this.actor || (request.operationId !== base && request.operationId !== `${base}/resume`) || request.requestFingerprint !== fingerprint)
      throw new DraftError('The saved acceptance identity does not match this review.',409);
    const result = await this.ctx.store.recoverTransaction!(request);
    if (result.status !== 'committed') throw new DraftError('The saved acceptance needs receipt recovery. Retry the same review.',503,result);
    const saved = env ?? (await this.read(draft.id)).env;
    if (!result.receipt.document.writes.some(write => write.path === saved.meta?.path && write.afterContentHash?.slice(0,40) === token(saved)))
      throw new DraftError('The saved review changed after acceptance. Its original receipt remains authoritative.',409);
    if(currentAction())await settleActionTransaction(request,result);
    return result;
  }

  private async stageAcceptance(raw: unknown, request: TransactionRequest): Promise<DraftRecord> {
    this.validate(raw,'accept');
    const body = object(raw);const id = String(body.draftId);
    return withRecordLock(this.ctx.store,id,async()=>{
      let {env,draft} = await this.read(id);
      if(draft.revision!==body.revision || draft.compiled.reviewHash!==body.reviewHash) throw new DraftError('Draft changed. Review the current revision before accepting.',409);
      if(draft.status==='accepted') return draft;
      if(draft.status==='rejected') throw new DraftError('This review was rejected. Compile a new review before accepting.',409);
      const lockSources=async<T>(ids:string[],fn:()=>Promise<T>):Promise<T>=>ids.length?withRecordLock(this.ctx.store,`write:${ids[0]}`,()=>lockSources(ids.slice(1),fn)):fn();
      return lockSources(Object.keys(draft.compiled.reads).sort(),async()=>{
      if(!draft.compiled.canAccept) throw new DraftError('Draft is blocked. Correct the validation or policy diagnostics.');
      const baselines = new Map((draft.compiled.updates ?? []).map(before => [before.recordId, before]));
      const sourceAuthority=await this.ctx.authorizationService?.buildAclSnapshot?.();
      for(const [source,hash] of Object.entries(draft.compiled.reads)){
        const record=await this.authorizedRead(source,sourceAuthority);
        const written = draft.status === 'incomplete' && baselines.has(source) && draft.compiled.writes.find(write => write.recordId === source);
        if(contentHash(record.payload)!==hash && (!written || record.schemaId !== written.schemaId || contentHash(record.payload) !== contentHash(written.payload))) throw new DraftError('Source changed. Reload and review the draft.',409);
      }
      const adapter=adapters()[draft.input.adapter];
      if(!adapter || !adapter.operations.includes(String(draft.input.intent.operation))) throw new DraftError('Draft adapter is no longer available.');
      const compiled=await this.evaluate(draft,adapter,new Set(draft.compiled.writes.filter(w=>!baselines.has(w.recordId)).map(w=>w.recordId)),baselines);
      const semantic=(value:CompiledDraft)=>{const clean=(record:RecordEnvelope)=>{const copy=structuredClone(record);delete copy.meta;if(object(copy.payload).kind==='record-revision')delete (copy.payload as Record<string,unknown>).createdAt;return copy;};return contentHash({intent:value.normalizedIntent?.payload,projection:value.projection,writes:value.writes.map(clean),reads:value.reads,policy:value.policy,result:value.result,diagnostics:value.diagnostics,...(value.updates?{updates:value.updates.map(clean)}:{})});};
      if(!compiled.canAccept || compiled.reviewHash!==body.reviewHash && !(draft.status==='incomplete'&&semantic(compiled)===semantic(draft.compiled))) throw new DraftError('Draft or policy changed. Recompile and review before accepting.',409);
      const insert = draft.input.adapter==='cll-record-change' || draft.input.adapter==='local-record-creation' && String(draft.input.intent.requestId).startsWith('cll-insert/');
      if (insert) {
        if (!this.insertGuard) throw new DraftError('Use the authenticated CLL review to approve this insert.',403);
        await this.insertGuard(draft.input,compiled);
      }
      // Adapter-level accept-time composition (architect ruling MATRESRECV
      // D1/D2 option (a)): the generic loop ASKS the adapter — invoked iff
      // the adapter declares the hook; no `adapter ===` or `kind ===` branch
      // participates. acceptNow is ONE clock value per accept (the injectable
      // ctor clock), so an accept-time stamp (attestedAt) is the acceptance
      // time, never a compile artifact. The hook returns the plan the loop
      // writes plus the per-record volatile-field exemptions (payload keys
      // exempt from the prior-content comparison — the exemption set comes
      // FROM the hook, never inferred generically). Adapters WITHOUT the
      // hook keep byte-identical behavior (writes unchanged, exemptions
      // empty, the clock never read).
      const authoring = draftAdapters[draft.input.adapter]!;
      await authoring.guardAccept?.(this.ctx,this.actor,structuredClone(draft.input.intent),compiled.writes,{...structuredClone(draft.input),review:body});
      let writes = compiled.writes;
      let volatile: Record<string,string[]> = {};
      if(authoring.onAccept){
        // OQ-4 OPT-A: the hook receives the draft's stored input (intent +
        // target) as ONE additive trailing arg. The edit-record arm arms its
        // single governed edit from it; existing hooks (receiving, chain)
        // ignore the extra arg — additive, byte-identical.
        const outcome = await authoring.onAccept(compiled.writes,this.clock(),this.ctx.store,
          { intent: structuredClone(draft.input.intent), ...(draft.input.target !== undefined ? { target: draft.input.target } : {}) });
        writes = outcome.writes;
        volatile = outcome.volatileFields ?? {};
      }
      // Prior-content comparison over each record's payload with its
      // volatileFields keys stripped from BOTH sides: prior-exists-equal-
      // modulo-volatile => already accepted (the create is skipped below,
      // the owner policy is kept) — idempotence, AC-2(ii).
      const comparable=(payload:unknown,recordId:string)=>{
        const exempt=volatile[recordId];
        const copy={...object(payload)};
        if(!exempt || exempt.length===0)return copy;
        for(const key of exempt)delete copy[key];
        return copy;
      };
      const isAfter = (prior: RecordEnvelope, write: RecordEnvelope) => prior.schemaId === write.schemaId && contentHash(comparable(prior.payload,write.recordId)) === contentHash(comparable(write.payload,write.recordId));
      const isBefore = (prior: RecordEnvelope, write: RecordEnvelope) => {
        const before = baselines.get(write.recordId);
        return !!before && prior.schemaId === before.schemaId && contentHash(prior.payload) === contentHash(before.payload);
      };
      for(const write of writes){
        const prior=await this.ctx.store.get(write.recordId);
        if(baselines.has(write.recordId) && (!prior || !isAfter(prior,write) && !isBefore(prior,write))) throw new DraftError(`Record ${write.recordId} changed during save.`,409);
        if(prior && !isAfter(prior,write) && !isBefore(prior,write))throw new DraftError(`Record ${write.recordId} changed during save.`,409);
        if(baselines.has(write.recordId) && this.ctx.authorizationService && !await this.ctx.authorizationService.canAccess(this.actor,'write',prior!))throw new DraftError('Write access denied.',403);
      }
      // No writes until the entire plan has passed schema/lint/policy validation again.

        for(const write of writes){
          const prior=await this.ctx.store.get(write.recordId);
          if(baselines.has(write.recordId)) {
            if(!prior || !isAfter(prior,write) && !isBefore(prior,write))throw new DraftError(`Record ${write.recordId} changed during save.`,409);
            if(!isAfter(prior,write)) {
              if(adapter.captureRevisionsOnUpdate)await new RecordRevisionService(this.ctx.store,this.clock).capture(prior,this.actor,'edit');
              const saved=await this.ctx.store.update({envelope:write,...(token(prior)?{expectedSha:token(prior)!}:{}),actor:this.actor,message:`Accept draft ${id}`});
              // A failed scientific write is an INCOMPLETE save, never a silent
              // one: the scientist must retry Accept to finish the same draft
              // (RunExecution.test.ts pins this receipt contract).
              if(!saved.success)throw new DraftError(`Save incomplete; retry Accept and save to finish the same draft. ${saved.error??`Could not update ${write.recordId}`}`,saved.validation||saved.lint?422:503);
            }
            if(adapter.captureRevisionsOnUpdate)await new RecordRevisionService(this.ctx.store,this.clock).capture((await this.ctx.store.get(write.recordId))!,this.actor,'edit');
          } else if(prior && !isAfter(prior,write)) throw new DraftError(`Record ${write.recordId} changed during save.`,409);
          else if(!prior){
            const saved=await this.ctx.store.create({envelope:write,message:`Accept draft ${id}`});
            if(!saved.success) throw new DraftError(`Save incomplete; retry Accept and save to finish the same draft. ${saved.error??`Could not save ${write.recordId}`}`,saved.validation||saved.lint?422:503);
          }
          // The scientific write landed but the owner-policy step failed: this
          // is an INCOMPLETE save, never a silent one. COMMIT the landed write
          // and mark the draft 'incomplete' (the scientist keeps the durable
          // work), then let the caller surface the incomplete-save contract so
          // Accept can be retried to finish the same draft. The retry gets a
          // fresh transaction identity (see acceptRequest) so it re-runs the
          // resume checks instead of replaying this partial receipt.
          if(this.ctx.authorizationService && !await this.ctx.authorizationService.ensureOwnerPolicy(write,this.actor)){
            if (insert) throw new DraftError('Could not assign record ownership. Insert rolled back.',503);
            await this.persist({ ...draft, status: 'incomplete' }, env);
            return { ...draft, status: 'incomplete' };
          }
        }
        const accepted: DraftRecord={...draft,status:'accepted',acceptance:{version:1,request}};
        await this.persist(accepted,env);
        await this.ctx.actionProvenance?.recordScientificSave({recordId:id,schemaId,payload:accepted},draft.input.adapter,String(draft.input.intent.operation),draft.compiled.reviewHash,writes);
        // L2-NOUN-CREATION-JOURNEY-1 (u2resume-v2): the ONE committed effect is now
        // durable (accepted status persisted). A draft whose input declares the
        // noun-create journey link resumes the parked origin turn BY IDENTITY — the
        // pure u1journey leg classifies the return and the store compare-and-set
        // flips the checkpoint to 'resumed' at most once. Every refusal is NOTED on
        // the result; the seam never throws out of accept and never re-commits the
        // creation. Unlinked drafts: the checkpoint store is untouched.
        return accepted;
      });
    });
  }
  async reject(raw: unknown, reuse?:{recordId:string;revision:string}) {
    this.validate(raw, 'accept');
    const body = object(raw), id = String(body.draftId);
    return withRecordLock(this.ctx.store, id, async () => {
      const { env, draft } = await this.read(id);
      if (draft.revision !== body.revision || draft.compiled.reviewHash !== body.reviewHash) throw new DraftError('Draft changed. Review the current revision.', 409);
      if (reuse && !String(draft.input.intent.requestId).startsWith('cll-insert/'))
        throw new DraftError('Reuse requires a reviewed CLL proposal.',409);
      if (draft.status === 'rejected' && contentHash(draft.input.reuse)!==contentHash(reuse))
        throw new DraftError('The review already has a different decision.',409);
      if (draft.status === 'rejected') {const {settleNativeDraftTask}=await import('./NativeDraftTask.js');const agentTaskView=await settleNativeDraftTask(this.ctx,this.actor,draft);return {rejected:true,...(agentTaskView?{agentTaskView}:{})}}
      if (draft.status !== 'review') throw new DraftError('A saved or incomplete save cannot be rejected. Finish the existing save first.', 409);
      await this.persist({ ...draft, ...(reuse?{input:{...draft.input,reuse}}:{}), status: 'rejected' }, env);
      await this.ctx.actionProvenance?.recordExternal('cancelled',draft.id+'/'+draft.revision,{reason:'Native draft review rejected by its actor.'});
      const {settleNativeDraftTask}=await import('./NativeDraftTask.js'),agentTaskView=await settleNativeDraftTask(this.ctx,this.actor,{...draft,status:'rejected'});
      return { rejected: true,...(agentTaskView?{agentTaskView}:{}) };
    });
  }
  async get(id:string){const {draft,env}=await this.read(id);return {input:draft.input,status:draft.status,compiled:draft.compiled,...(draft.status==='accepted'?{accepted:await this.acceptedResult(draft,await this.recoverAcceptance(draft,env))}:{})}}
  private async acceptedResult(draft: DraftRecord, transaction?: Extract<TransactionResult,{status:'committed'}>): Promise<Record<string, unknown>> {
    const result = {
      ...draft.compiled.result,
      ...(transaction ? {transaction:{status:'committed', receipt:transaction.receipt, ...(transaction.postCommitError ? {diagnostic:transaction.postCommitError} : {})}} : {}),
    };
    if (transaction && !durabilitySatisfied(transaction.receipt))
      return {...result, settlement:{status:'pending', message:'Changes are saved locally. Required synchronization is pending; retry this review to finish.'}};
    const linked = Boolean(draft.input.taskOwner || object(object(draft.input).journey).checkpointId);
    try {
      const ack = transaction && linked ? await readSettlement(this.ctx,transaction.receipt) : undefined;
      const journeyResume = ack?.journeyResume ?? await this.resumeNounCreateJourney(draft);
      let agentTaskView;
      if (ack && draft.input.taskOwner) {
        const {readAgentTask} = await import('../agent-runtime/TaskProjection.js');
        const {taskRoot} = await import('../agent-runtime/WorkspaceTaskEntry.js');
        agentTaskView = await readAgentTask(this.ctx,taskRoot(this.ctx),this.actor,draft.input.taskOwner.conversationId);
      } else if (!ack) {
        const {acceptedWorkspaceTask} = await import('../agent-runtime/WorkspaceTaskEntry.js');
        const {settleNativeDraftTask} = await import('./NativeDraftTask.js');
        agentTaskView = await acceptedWorkspaceTask(this.ctx,this.actor,draft) ?? await settleNativeDraftTask(this.ctx,this.actor,draft);
      }
      const pending = journeyResume && journeyResume.resumed === false;
      if (transaction && linked && !ack && !pending) await acknowledgeSettlement(this.ctx,transaction.receipt,journeyResume);
      return {
        ...result, ...(journeyResume ? {journeyResume} : {}), ...(agentTaskView ? {agentTaskView} : {}),
        ...(pending ? {settlement:{status:'pending',message:'Changes are saved. The original journey still needs attention.'}} : {}),
      };
    } catch (error) {
      return {...result, settlement:{status:'pending',message:'Changes are saved. Conversation settlement will retry from this receipt.',diagnostic:(error as Error).message}};
    }
  }

  /** L2-NOUN-CREATION-JOURNEY-1 (u2resume-v2) — the return half of the declared noun-create
   * journey, live at the accept seam. The link is DATA on the draft record (input.journey —
   * the open object of form-draft.schema.yaml): the parked checkpoint id, the ai-threads
   * store segments, and the ONE material record the parked checkpoint asked to create.
   * Identity only: the return cites the committed record and its observed revision token;
   * the origin prompt is recompiled from the checkpoint's verbatim anchor, never re-resolved. */
  private async resumeNounCreateJourney(draft: DraftRecord): Promise<Record<string,unknown> | undefined> {
    const link = object(object(draft.input).journey);
    if(typeof link.checkpointId !== 'string' || link.checkpointId.length === 0) return undefined;
    const note = (refusal: { code: string; message: string }) => ({ resumed: false, checkpointId: link.checkpointId, refusal });
    try {
      // Same root server.ts:1012-1013 wires (env override first; the workspace default otherwise).
      const store = new PendingIntentStore({
        rootDir: process.env.AI_THREADS_ROOT || join(this.ctx.workspaceRoot, 'var', 'ai-threads'),
        originCheck: cp => restoreCheckpoint(cp, this.ctx.store),
        userId: this.actor,
        endpoint: typeof link.endpoint === 'string' && link.endpoint !== '' ? link.endpoint : 'agent-chat',
        threadId: typeof link.threadRef === 'string' ? link.threadRef : '',
      });
      const checkpoint = await store.load(link.checkpointId);
      if(!checkpoint) return note({ code: 'checkpoint-not-found', message: `no checkpoint document is stored for this thread; the creation committed and stays the only effect` });
      const declaration = loadJourneyDocument(checkpoint.journey_ref);
      if(declaration === undefined) return note({ code: 'journey-declaration-missing', message: `no shipped journey declaration declares '${checkpoint.journey_ref}'` });
      const journey = journeyRefFromDocument(declaration);
      const committedRecordId = typeof link.materialRecordId === 'string' ? link.materialRecordId : '';
      const write = draft.compiled.writes.find(output => output.recordId === committedRecordId);
      if (!write) return note({ code: 'output-not-in-draft', message: 'The linked record is not an output of the accepted draft.' });
      const materialEnv = await this.ctx.store.get(committedRecordId);
      if (!materialEnv) return note({ code: 'material-record-missing', message: `Committed record ${committedRecordId} is missing.` });
      if (materialEnv.schemaId !== write.schemaId || contentHash(materialEnv.payload) !== contentHash(write.payload))
        return note({ code: 'output-changed', message: `Record ${committedRecordId} differs from the reviewed output.` });
      const committedRevision = token(materialEnv);
      if (!committedRevision) return note({ code: 'output-revision-missing', message: `No stored revision for ${committedRecordId}.` });

      const receiptId = `RESUME-${draft.id}-r${draft.revision}`;
      let receipt = checkpoint.resume_receipt;
      let delta;
      if (checkpoint.status === 'resumed' && receipt?.receipt_id === receiptId) {
        const origin = await restoreCheckpoint(checkpoint, this.ctx.store);
        if (!origin.restorable) return note({ code: origin.code, message: origin.message });
        delta = checkpoint.context_deltas?.find(item => item.delta_id === receipt?.delta_id &&
          item.entries.some(entry => entry.source_records.some(source =>
            source.record_id === committedRecordId && source.revision === committedRevision)));
        if (!delta) return note({ code: 'output-revision-mismatch', message: 'The completion no longer matches its retained output revision.' });
      } else {
        const at = this.clock();
        const verdict = resumeAfterMaterialCreation({
          checkpoint, journey,
          creation: { committedRecordId, committedRevision, resultType: 'completed', acceptedBy: { actor: this.actor, at } },
        });
        if (verdict.kind !== 'resume') return note({ code: verdict.code, message: verdict.message });
        delta = verdict.delta;
        const resumed = await store.resume(checkpoint.checkpoint_id, {
          expectedVersion: checkpoint.concurrency_version, receiptId, resumedAt: at, resumedBy: this.actor,
          outcome: `draft ${draft.id} committed record ${committedRecordId}; the origin turn resumes by identity`,
          delta,
        });
        if (!resumed.ok) return note(resumed.diagnostics[0] ?? { code: 'resume-refused', message: 'Checkpoint resume refused.' });
        receipt = resumed.checkpoint.resume_receipt;
      }
      return {
        resumed: true, checkpointId: checkpoint.checkpoint_id, originPromptText: checkpoint.request_anchor.verbatim_text,
        delta, checkpointRef: journey.checkpointRef, requireExplicitResume: journey.requireExplicitResume,
        committedRecordId, committedRevision, receipt,
      };
    } catch(error) {
      return note({ code: 'resume-error', message: (error as Error).message });
    }
  }
}

/** Catch up controller metadata from accepted Git records, never from a new model request. */
export async function replayAcceptedDraftSettlements(ctx:AppContext):Promise<{complete:number;pending:number}> {
  let complete = 0, pending = 0;
  for (const record of await ctx.store.list({kind:'form-draft'})) {
    const draft = object(record.payload);
    if (draft.status !== 'accepted' || !draft.acceptance || typeof draft.actor !== 'string') continue;
    const input = object(draft.input);
    if (!input.taskOwner && !object(input.journey).checkpointId) continue;
    try {
      const view = await new FormDraftService(ctx,draft.actor).get(record.recordId);
      if (object(object(view.accepted).settlement).status === 'pending') pending++;
      else complete++;
    } catch (error) {
      pending++;
      console.warn('Accepted draft settlement remains pending:',record.recordId,error);
    }
  }
  return {complete,pending};
}
