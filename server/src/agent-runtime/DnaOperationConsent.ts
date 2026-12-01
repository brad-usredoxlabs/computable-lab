import type {AppContext} from '../server.js';
import type {RuntimeAction} from './types.js';
import {resolveOperationConsent} from './OperationConsent.js';
import {scientificAuthority} from '../analysis/ScientificCommitment.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {sequenceProjectIds} from '../sequences/SequenceProjectScope.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
export async function dnaOperationConsent(ctx:AppContext,actor:string,action:RuntimeAction,operation:string){
    const scopeId=String(action.input.studyId??sequenceProjectIds(action.input)[0]??object(object(action.workingValues.collection).revisionRef).id??'');
    const resource=scopeId?await new SequenceService(ctx,actor).read(scopeId):undefined,payload:Record<string,any>={...object(resource?.payload),recordId:resource?.recordId};
    const decision=await resolveOperationConsent(ctx,{component:'dna-alignment',operation},{actor:actor,trigger:'user-request',scope:{organizationId:String(payload.organizationId??ctx.appConfig?.lab?.policyBundleId??'POL-SANDBOX'),...(scopeId?{projectId:scopeId}:{})}});
    if(decision.disposition==='blocked'||operation==='execute-mafft'&&!decision.automaticPathEligible)throw new AgentRuntimeError(decision.reasons.filter(r=>r.disposition!=='allow').map(r=>r.reason).join(' '),403);
    if(decision.commitmentRules.some(rule=>rule.signature))throw new AgentRuntimeError('This DNA adoption requires an explicit configured signature. This native path cannot apply that signoff; the original evidence remains available.',403);
    if(decision.additionalReview){const authority=await scientificAuthority(ctx,actor,payload,decision.authority);if(!authority.authorized)throw new AgentRuntimeError('This scientific Save requires '+decision.authority+' authority on its source scope.',403);}
}
/** Native acceptance uses the stored owner and review, including direct HTTP retries.
 * Standalone/unversioned sequence workflows keep their separately tracked contract. */
export async function guardDnaNativeConsent(ctx:AppContext,actor:string,intent:Record<string,unknown>,input?:Record<string,any>){
 const owner=object(input?.taskOwner);if(!owner.conversationId)return;
 const state=await new AgentTaskRuntime(ctx,taskRoot(ctx),actor).get(String(owner.conversationId)),task=state.tasks.find(t=>t.taskId===owner.taskId);
 const action=task?.actions.find(a=>a.adapterId==='dna-alignment'&&contentHash(a.review)===contentHash(input?.review));
 if(!action)throw new AgentRuntimeError('The original DNA native review changed.',409);
 await dnaOperationConsent(ctx,actor,action,String(intent.operation));
}
