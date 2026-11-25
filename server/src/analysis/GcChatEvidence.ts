import {object,token} from '../revisions/RecordRevisionService.js';
import type {RecordEnvelope} from '../store/types.js';
import {gcEngineContract} from './GcEngineContract.js';

/** The full measured table is supplied separately. Keep the producing run and
 * artifact identities, settings, metrics and failures; engine logs and inline
 * signal arrays remain in their saved records rather than being duplicated in
 * every language-model request. This is a semantic projection, not a row cap. */
export function gcIntegrationChatEvidence(record:RecordEnvelope) {
 const payload=object(record.payload),manifest=object(payload.outputManifest);
 return {id:record.recordId,revision:token(record),status:payload.status,parameters:payload.parameters,
  revisionRef:payload.revisionRef,frozenRevisionRef:payload.frozenRevisionRef,
  artifacts:manifest.artifactRefs??{},metrics:manifest.metrics??{},engineProvenance:payload.engineProvenance??null,engineContract:gcEngineContract(payload),
  ...(payload.error?{error:payload.error}:{}),...(payload.failure?{failure:payload.failure}:{}),
 };
}
