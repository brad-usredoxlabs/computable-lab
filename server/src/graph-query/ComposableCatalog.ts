import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {Validator} from '../validation/types.js';
import type {ComposableQueryError,QueryDiagnosticCode} from './composableTypes.js';
export const COMPOSABLE_BASE='https://computable-lab.com/schema/computable-lab/query/';
export type {CatalogField,CatalogNode,CatalogRelation,ComposableCatalog} from './composableTypes.js';
import type {ComposableCatalog} from './composableTypes.js';
export type QueryIssue=NonNullable<ComposableQueryError['error']['issues']>[number];
export class ComposableError extends Error {
 constructor(readonly code:QueryDiagnosticCode,message:string,readonly recovery:ComposableQueryError['error']['recovery']='repair-query',readonly issues?:QueryIssue[]){super(message);}
 result():ComposableQueryError{return {queryVersion:2,error:{code:this.code,message:this.message,recovery:this.recovery,...(this.issues?{issues:this.issues}:{})}};}
}
export function loadComposableCatalog(validator:Validator):ComposableCatalog {
 const value:unknown=parse(readFileSync(new URL('../../../config/agent/composable-graph-query.yaml',import.meta.url),'utf8'));
 const valid=validator.validate(value,COMPOSABLE_BASE+'composable-graph-catalog.schema.yaml');
 if(!valid.valid)throw new Error('Invalid composable graph catalog: '+JSON.stringify(valid.errors));
 // A query can neither replace the installed vocabulary nor raise its budgets.
 const freeze=(v:any):any=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
 return freeze(value) as ComposableCatalog;
}
