import { AjvValidator } from '../validation/AjvValidator.js';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
export interface RetrievalPolicy {
  version: number;
  serviceActor: string | null;
  privateKinds: string[];
  knownVerbs: string[];
  sourceInheritance: Record<string, string>;
  projection: {
    version: number;
    batchRows: number;
    batchBytes: number;
    adapterKinds: string[];
    eventGraphKind: string;
    referenceVerb: string;
    excludedKeys: string[];
    maxTextCharacters: number;
    maxVisitedValues: number;
  };
  relations: Array<{
    path: string;
    verb: string;
    ownerKind?: string;
    when?: { path: string; value: string };
  }>;
  query: {
    maxAclRows: number;
    maxRecordReads: number;
    maxDepth: number;
    maxNodes: number;
    maxVisited: number;
    timeoutMs: number;
    excludedBodyKinds: string[];
  };
  provenance: {
    receiptVerb: string;
    receiptType: string;
    receiptPrefix: string;
    auditKind: string;
    actionSubjectType: string;
    subjectIdPath: string;
    subjectTypePath: string;
    requestRelationsPath: string;
    requestRelationNamePath: string;
    requestRelationTargetPath: string;
    actionEdges: Array<{ path: string; verb: string }>;
    receiptPath: string;
  };
}
export const retrievalPolicy = parse(
  readFileSync(new URL('../../../config/agent/graph-retrieval.yaml', import.meta.url), 'utf8'),
) as RetrievalPolicy;
const policyValidation = new AjvValidator().validateWithSchema(
  retrievalPolicy,
  parse(
    readFileSync(
      new URL('../../../schema/query/graph-retrieval-policy.schema.yaml', import.meta.url),
      'utf8',
    ),
  ),
);
if (!policyValidation.valid)
  throw new Error('Invalid graph retrieval policy: ' + JSON.stringify(policyValidation.errors));
