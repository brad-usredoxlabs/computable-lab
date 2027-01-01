/**
 * Frontend client for the Graph Search Engine — the single read-oriented query
 * layer over the lab graph. The wire query/result shape mirrors the server's
 * canonical GraphQuery/GraphResult exactly (spec specs/graph-search.md §3-§6);
 * this file is the only place the frontend touches that DSL.
 */

import { request } from './client'
import type { GraphQuery, GraphResult, GraphNode } from '../../../../server/src/graph-query/types'
import type { ComposableGraphQuery, ComposableGraphResult, QueryCapabilities } from '../../../../server/src/graph-query/composableTypes'
export type { GraphQuery, GraphResult, GraphNode, GraphNodeSource, GraphEdge, QueryScope, QueryCondition, ConditionOperator, AggregateMeasure, FindQuery as GraphFindQuery } from '../../../../server/src/graph-query/types'
export type { ComposableGraphQuery, ComposableGraphResult, ComposableQueryError, QueryCapabilities } from '../../../../server/src/graph-query/composableTypes'
import type { FindQuery as GraphFindQuery } from '../../../../server/src/graph-query/types'
import type {QuestionRequest,QuestionResult} from '../../../../server/src/graph-query/questionTypes'
export type {QuestionRequest,QuestionResult} from '../../../../server/src/graph-query/questionTypes'

export function graphSearch(query: GraphQuery,signal?:AbortSignal): Promise<GraphResult> {
  return request('/search/graph', {method:'POST',body:JSON.stringify(query),...(signal?{signal}:{})})
}

export function graphQuery(query:ComposableGraphQuery,signal?:AbortSignal):Promise<ComposableGraphResult>{
  return request('/search/graph',{method:'POST',body:JSON.stringify(query),...(signal?{signal}:{})})
}

export function graphQueryCapabilities():Promise<QueryCapabilities>{
  return request('/search/graph/capabilities')
}

/** Ready question plans execute on the server. Clarification/unsupported states
 * contain no executable query; the UI must not manufacture a fallback. */
export function planGraphQuestion(input:QuestionRequest,signal?:AbortSignal):Promise<QuestionResult>{
 const question={...input,...(input.timeZone?{}:{timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})}
 return request('/search/graph/plan',{method:'POST',body:JSON.stringify(question),...(signal?{signal}:{})})
}

export interface PlanResult {
  query: GraphQuery
  explain: string
  deterministic: boolean
}

/** Plan a natural-language request into a structured query (spec §16). */
export function graphPlanSearch(text: string,signal?:AbortSignal): Promise<PlanResult> {
  return request('/search/graph/plan',{method:'POST',body:JSON.stringify({text}),...(signal?{signal}:{})})
}

export function createGraphCollection(nodeIds: string[]): Promise<{ handle: string }> {
  return request('/search/graph/collections',{method:'POST',body:JSON.stringify({nodeIds})})
}

export function createGraphSelection(collection: string, nodeIds: string[]): Promise<{ handle: string }> {
  return request('/search/graph/selections',{method:'POST',body:JSON.stringify({collection,nodeIds})})
}

export function graphAiContext(selection: string, prompt: string): Promise<{prompt:string;selection:string;nodeIds:string[]}> {
  return request('/search/graph/ai-context',{method:'POST',body:JSON.stringify({selection,prompt})})
}

export interface VesselContextResult {
  instances: GraphNode[]
  aliquots: GraphNode[]
  count: number
}

/** Find tube / stock / aliquot vessel contexts that hold a material. */
export function graphContext(material: string): Promise<VesselContextResult> {
  return request('/search/graph/context',{method:'POST',body:JSON.stringify({material})})
}

/** Convenience for the demo/wells query the Find UI builds (dotted expansion). */
export function wellsTreatedQuery(material: string, limit = 200): GraphFindQuery {
  return {
    op: 'find',
    type: 'well',
    where: [{ field: 'treatment.name', operator: 'contains', value: material }],
    limit,
  }
}
