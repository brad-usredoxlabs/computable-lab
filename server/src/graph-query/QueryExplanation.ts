import type {ComposableGraphQuery} from './composableTypes.js';
/** Describe only the actual validated query. No model-written interpretation is
 * accepted as an explanation of the executor's behavior. */
export function explainQuery(q:ComposableGraphQuery):string{
 const parts=['Find '+q.match.nodes.map(n=>n.kind+' as '+n.as).join(', ')];
 if(q.match.edges.length)parts.push('Relationships: '+q.match.edges.map(e=>e.from+' '+e.via+' '+e.to+(e.length?' '+JSON.stringify(e.length):'')+(e.qualifiers?' with '+JSON.stringify(e.qualifiers):'')).join('; '));
 const details={parameters:q.parameters,selectors:q.match.nodes.filter(n=>n.selector).map(n=>({node:n.as,selector:n.selector})),scope:q.scope,snapshot:q.snapshot??{mode:'current'},seeds:q.seeds,matchFilter:q.match.where,optional:q.optional,filter:q.where,return:q.return,groupBy:q.groupBy,distinct:q.distinct??false,orderBy:q.orderBy};
 parts.push('Evaluated query: '+JSON.stringify(details));
 parts.push('Filters, grouping and distinct precede display pagination; coverage is limited to authorized sources.');
 return parts.join('. ');
}
