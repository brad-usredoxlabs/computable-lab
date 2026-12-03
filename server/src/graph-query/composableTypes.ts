/** Browser-safe mirrors of the v2 helper schemas. These types do not admit or execute a query.
 * YAML/Ajv own the wire contract; the shared compiler and executor enforce catalog semantics. */
import type {SourceVersion,HistoricalLocator,Citation} from '../retrieval/types.js';
import type {QueryScope} from './types.js';

export type QueryScalar=string|number|boolean|null;
export interface PrivateJournalSource {kind:'private-journal';ownerId:string;group:'requests'|'actions'|'sources'|'history-projections';entryId:string;integrityHash:string}
export type QuerySourceVersion=SourceVersion|PrivateJournalSource;
export type QueryParameter=
 |{type:'text';value:string}|{type:'number';value:number}|{type:'boolean';value:boolean}
 |{type:'datetime';value:string}|{type:'identity';value:string}|{type:'source';value:QuerySourceVersion}
 |{type:'quantity';value:number;unit:string}|{type:'list';value:QueryScalar[]};
export type QueryValue=
 |{kind:'field';node:string;field:string}|{kind:'param';name:string}
 |{kind:'literal';value:QueryScalar}|{kind:'list';items:QueryScalar[]}
 |{kind:'reference';node:string;equality:'identity'|'version'}|{kind:'passages';node:string};
export type QueryCondition=
 |{op:'eq'|'ne'|'gt'|'gte'|'lt'|'lte'|'contains'|'in'|'notIn';left:QueryValue;right:QueryValue}
 |{op:'and'|'or';args:QueryCondition[]}|{op:'not';arg:QueryCondition}
 |{op:'isNull'|'isNotNull';value:QueryValue}|{op:'exists'|'notExists';match:QueryPattern};
export type QuerySelector={mode:'identity';id:QueryValue}|{mode:'exact';source:QueryValue}|{mode:'as-used';action:QueryValue};
export interface QueryPattern {
 nodes:Array<{as:string;kind:string;selector?:QuerySelector}>;
 edges:Array<{as?:string;from:string;via:string;to:string;length?:{min:number;max:number;mode:'simple'};qualifiers?:Record<string,QueryValue>}>;
 where?:QueryCondition;
}
export type QueryAggregate={kind:'aggregate';op:'countRows'}|{kind:'aggregate';op:'countDistinct'|'sum'|'mean'|'median'|'min'|'max'|'stddev';value:QueryValue};
export interface ComposableGraphQuery {
 queryVersion:2;op:'match';parameters?:Record<string,QueryParameter>;scope?:Pick<QueryScope,'type'|'id'>;
 snapshot?:{mode:'current'}|{mode:'action-bound';actionId:string}|{mode:'explicit';sources:QuerySourceVersion[]};
 seeds?:Array<{node:string;query:QueryValue;adapterIds?:string[];limit?:number}>;
 match:QueryPattern;optional?:QueryPattern[];where?:QueryCondition;
 return:Array<{as:string;expression:QueryValue|QueryAggregate;label?:string}>;
 groupBy?:QueryValue[];distinct?:boolean;
 orderBy?:Array<{column:string;direction:'asc'|'desc';nulls:'first'|'last'}>;
 page?:{size:number;cursor?:string};explain?:boolean;
}
export type BindingCell=
 |{type:'text';value:string}|{type:'number';value:number}|{type:'boolean';value:boolean}
 |{type:'datetime';value:string}|{type:'quantity';value:number;unit:string}
 |{type:'reference';value:{id:string;kind:string;source:QuerySourceVersion;projectedPath?:string}}
 |{type:'citations';value:Citation[]}|{type:'null';reason:'unbound'|'not-recorded'|'unavailable'};
export type QueryDiagnosticCode='invalid-query'|'unsupported-version'|'version-not-admitted'|'unknown-variable'|'unbound-parameter'|'invalid-kind'|'invalid-field'|'invalid-relationship'|'type-mismatch'|'unit-mismatch'|'disconnected-pattern'|'incomplete-coverage'|'source-unavailable'|'version-unavailable'|'index-not-current'|'extraction-unavailable'|'budget-exceeded'|'cancelled'|'clarification-required'|'unauthenticated';
export interface QueryGap {code:QueryDiagnosticCode;message:string}
export interface BindingRow {key:string;values:Record<string,BindingCell>;proofIds:string[]}
export interface BindingProof {
 id:string;meaning:'recorded-reference'|'used-input'|'produced-output'|'scientific-decision'|'signature'|'recorded-inheritance'|'recorded-support'|'recovered-observation'|'text-relevance';
 source:QuerySourceVersion|HistoricalLocator;fieldPath:string;relation?:string;
}
export interface BindingColumn {id:string;label:string;type:Exclude<BindingCell['type'],'null'>;nullable:boolean;unit?:string;metric?:string;denominator?:string}
export interface QueryReadSnapshot {repositoryId:string;commit:string;graphGeneration:string;queryHash:string;permissionScopeHash:string;sourceSetHash:string}
interface BindingResultBase {queryVersion:2;resultType:'bindings';queryId:string;columns:BindingColumn[];rows:BindingRow[];proofs:BindingProof[];interpretation?:string}
interface CoverageBase {scope:'authorized-only';evaluatedBindings:number;gaps:QueryGap[]}
export type ComposableGraphResult=BindingResultBase&(
 |{snapshot:QueryReadSnapshot;coverage:CoverageBase&{state:'complete';count:{kind:'exact';value:number}};nextCursor?:string}
 |{snapshot:QueryReadSnapshot;coverage:CoverageBase&{state:'partial';count:{kind:'lower-bound';value:number}|{kind:'unknown'}};nextCursor?:string}
 |{snapshot?:never;coverage:CoverageBase&{state:'unavailable';count:{kind:'unknown'}};nextCursor?:never}
);
export interface ComposableQueryError {
 queryVersion:2;error:{code:QueryDiagnosticCode;message:string;recovery:'repair-query'|'refresh'|'narrow-scope'|'clarify'|'none';issues?:Array<{path:string;code:QueryDiagnosticCode;message:string;allowed?:string[]}>};
}
export interface QueryAdmissionInfo {featureVersion:string;stage:string;allowed:boolean;captureAffected:false;nodeKinds:string[];relations:string[];operators:string[]}
export interface QueryCapabilities {queryVersions:[1,2];readOnly:true;catalog:ComposableCatalog;planning?:import('./questionTypes.js').QuestionCapabilities;admission?:QueryAdmissionInfo}
export interface QueryCapture {
 id:string;query:Record<string,unknown>;interpretation:string;proofs:BindingProof[];
 outcome:{state:'complete'|'partial'|'unavailable'|'error';rowCount:number;error?:ComposableQueryError['error']};
 resultHash:string;observedAt:string;
}

export interface CatalogField {id:string;type:BindingColumn['type']|'identity';path:string;unit?:string;availability:string;schemaRef?:string;owner?:string}
export interface CatalogNode {id:string;schemaId?:string;availability:string;fields:CatalogField[];projectionPath?:string}
export interface CatalogRelation {id:string;from:string[];to:string[];availability:string;meaning:string;evidenceRule:string;sources:Array<{owner:string;path:string;schemaRef?:string;correlation?:string[]}>;qualifiers?:Array<{id:string;type:string;required:boolean}>}
export interface ComposableCatalog {
 version:1;queryVersion:2;
 schemas:{query:string;result:string;error:string};
 operators:{comparison:string[];boolean:string[];aggregate:string[];values:string[]};
 semantics:Record<string,string|boolean>;semanticValidation:string[];experience:Record<string,unknown>;
 admission:{stage:string;execute:boolean;advertise:boolean};
 transports:Array<{id:'http'|'mcp'|'native'|'ui';name:string;advertised:boolean}>;
 limits:{maxQueryBytes:number;maxPatterns:number;maxOptionalPatterns:number;maxBooleanDepth:number;maxPathLength:number;maxIntermediateBindings:number;maxRows:number;maxResultBytes:number;maxRecordReads:number;timeoutMs:number;maxCandidates:number;maxFieldReads:number;maxSteps:number;maxProofsPerRow:number;maxProofs:number};
 defaults:{snapshot:string;distinct:boolean;pageSize:number;pathMin:number;pathMax:number};nodes:CatalogNode[];relations:CatalogRelation[];
}
