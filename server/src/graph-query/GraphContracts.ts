import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {AjvValidator} from '../validation/AjvValidator.js';
const validator=new AjvValidator();
const compile=(file:string)=>validator.compile(parse(readFileSync(new URL('../../../schema/query/'+file,import.meta.url),'utf8')));
const query=compile('graph-query.schema.yaml'),result=compile('graph-result.schema.yaml');
export function assertGraphQuery(value:unknown):void{if(!query(value))throw Object.assign(new Error('invalid_query'),{status:400,issues:query.errors});}
export function assertGraphResult(value:unknown):void{if(!result(value))throw new Error('Invalid graph result contract: '+JSON.stringify(result.errors));}
