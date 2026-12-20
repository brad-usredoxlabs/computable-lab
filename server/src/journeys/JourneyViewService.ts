import {readOnlyJourneyContext} from './readOnlyContext.js';
import type {AppContext} from '../server.js';
import {AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';
import {definitions,projectJourney,validateJourneyInstallation} from './PresentationRegistry.js';
import {factReaders} from './JourneyFacts.js';
import {applyEvidenceFloor} from './evidenceFloor.js';
import type {JourneyContext} from './types.js';
export async function readJourneyView(ctx:AppContext,root:string,actor:string,id:string,input:unknown){
 const definition=definitions().find(d=>d.id===id);if(!definition)throw new AgentRuntimeError('Journey is not registered.',404);
 if(!ctx.validator.validate(input,definition.contextSchema).valid)throw new AgentRuntimeError('Invalid journey context.',400);
 const installed=(await validateJourneyInstallation(ctx,[definition]))[0]!;if(!installed.installed)throw new AgentRuntimeError('Journey is unavailable: '+installed.reasons.join(' '),503);
 const readContext=readOnlyJourneyContext(ctx);
 const facts=await factReaders[definition.factReader]!(readContext,definition,root,actor,input as JourneyContext);
 if(!ctx.validator.validate(facts,definition.factSchema).valid)throw new AgentRuntimeError('Native journey facts are invalid.',503);
 // Generic evidence floor: re-verify every emitted pin through the same
 // read-only context before the projection may claim verification.
 await applyEvidenceFloor(readContext,actor,facts);
 const view=projectJourney(definition,facts);
 const valid=ctx.validator.validate(view,'https://computable-lab.com/schema/computable-lab/workflow/journey-view.schema.yaml');if(!valid.valid)throw new AgentRuntimeError('Journey projection is invalid: '+JSON.stringify(valid.errors),503);return view;
}
