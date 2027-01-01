import {BASE} from './recordHarness.js';
import {NATIVE_AI_PROFILE} from '../agent-runtime/NativeProposal.js';
export const fixtureSchema=BASE+'fixture-new-proposal.schema.yaml';
export const fixtureOperation='retain-fixture-acquisition-note';
export function enrollFixture(spec:any){
 spec.discovery.conformanceProfile=NATIVE_AI_PROFILE;
 spec.discovery.nativeProposal={operations:[fixtureOperation],instruction:'Review the supplied fixture acquisition note.',readyMessage:'Review the fixture acquisition.'};
 spec.discovery.qualification={server:['src/agent-runtime/NativeProposal.test.ts'],app:['src/agent/AgentTaskProvider.test.tsx']};
 spec.discovery.operations.push({id:fixtureOperation,requestSchema:fixtureSchema,payloadSchema:fixtureSchema,effects:['domain_mutation'],consequences:['scientific-commitment'],acceptance:'native-save',completion:'saved',produces:['acquisition']});
 return spec;
}
export const fixturePayloadSchema={$id:fixtureSchema,type:'object',additionalProperties:false,required:['operation','note'],properties:{operation:{const:fixtureOperation},note:{type:'string',minLength:1},directory: {type:'string'}}};
