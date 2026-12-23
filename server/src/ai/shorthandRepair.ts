import { parse } from 'yaml';
import { isDeepStrictEqual } from 'node:util';
import { scientistIntentSchema, ScientistIntentValidationError } from '../compiler/scientistIntent/parseScientistIntent.js';

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => value && typeof value === 'object' ? value as Fields : {};
const own = (value: unknown, key: string) => Object.hasOwn(fields(value), key) ? fields(value)[key] : undefined;
export interface RejectedDraft {
  draft: string;
  diagnostics: string[];
  model: string;
}

function describe(node: Fields, depth = 0): string {
  if (depth > 3) return '…';
  if (node.type === 'array') return 'array (minimum '+(node.minItems ?? 0)+') of '+describe(fields(node.items), depth+1);
  if (node.type === 'object' && Array.isArray(node.required)) {
    return 'object with required fields {'+node.required.map(key =>
      JSON.stringify(key)+': '+describe(fields(own(node.properties, key)), depth+1)).join(', ')+'}';
  }
  if (Array.isArray(node.enum)) return 'one of '+JSON.stringify(node.enum);
  return String(node.type ?? 'schema-defined value');
}

function feedback(error: ScientistIntentValidationError) {
  return error.errors.slice(0, 12).map(raw => {
    const issue = fields(raw);
    const path = String(issue.path ?? '');
    const parts = path.split('/').slice(1);
    const params = fields(issue.params);
    const property = params.missingProperty ?? params.additionalProperty;
    if (typeof property === 'string') parts.push(property);
    let schema: Fields = scientistIntentSchema();
    let arrayHint = '';
    for (const key of parts) {
      schema = fields(schema.type === 'array' ? schema.items : own(schema.properties, key));
      if (key !== 'actions' && schema.type === 'array' && schema.items && fields(schema.items).type === 'object')
        arrayHint = describe(schema);
    }
    const message = String(issue.message ?? error.message).slice(0, 300);
    const location = parts.length ? '/'+parts.join('/') : 'document';
    const hint = arrayHint || (schema.type ? describe(schema) : '');
    return {parts, text: location+' — '+message+(hint ? '. Expected '+hint : '')};
  });
}

/** Retain failed submissions as evidence only. Never merge or coerce model output. */
export class ShorthandRepair {
  readonly attempts: RejectedDraft[] = [];
  private seen = new Set<string>();
  private protectedValues: {parts:string[]; value:unknown}[] = [];

  check(yaml: string) {
    if (!this.protectedValues.length) return;
    const parsed: unknown = parse(yaml);
    const changed = this.protectedValues.filter(({parts,value}) =>
      !isDeepStrictEqual(parts.reduce<unknown>(own, parsed), value));
    if (changed.length) throw new ScientistIntentValidationError('Repair changed previously valid fields',
      changed.map(({parts,value})=>({path:'/'+parts.join('/'), message:'Restore unchanged value '+JSON.stringify(value).slice(0,200)})));
  }

  reject(error: ScientistIntentValidationError, yaml: string, model: string, canContinue: boolean, alternate?: string) {
    const issues = feedback(error);
    const diagnostics = issues.length ? issues.map(i=>i.text) : [error.message];
    const signature = JSON.stringify([...diagnostics].sort());
    const repeated = this.seen.has(signature);
    this.seen.add(signature);
    this.attempts.push({draft:yaml, diagnostics, model});
    const n = this.attempts.length;
    if (n === 1) {
      // Protect sibling fields for localized errors. A malformed document or
      // unknown verb can require a different structure throughout the action.
      try {
        const {actions,intentId} = fields(parse(yaml));
        if (typeof intentId==='string' && intentId.trim() && issues.length &&
            issues.every(i=>i.parts[0]==='actions')) {
          this.protectedValues.push({parts:['intentId'],value:intentId});
        }
        if (Array.isArray(actions) && issues.length && issues.every(i=>i.parts[0]==='actions' && i.parts.length>=3)) {
          actions.forEach((action,index)=>{
            const bad = issues.filter(i=>i.parts[1]===String(index)).map(i=>i.parts[2]);
            if (bad.includes('action')) return;
            for (const [key,value] of Object.entries(fields(action))) {
              if (!bad.includes(key)) this.protectedValues.push({parts:['actions',String(index),key],value});
            }
          });
        }
      } catch { /* Invalid YAML has no reliable field paths. */ }
    }
    const retry = canContinue && !repeated && (n < 3 || (n === 3 && alternate && alternate !== model));
    const guidance = [
      'Change only the rejected fields. Preserve the intentId, all other actions, confirmed answers and quantities. Do not invent missing facts. Ask for clarification if needed.',
      ...new Set(diagnostics),
      ...(n>1 ? ['Review each nested item and required field against the shapes above before submitting.'] : []),
    ].join('\n');
    return {retry: Boolean(retry), alternate: retry && n===3 ? alternate : undefined, guidance,
      error:'The scientist-intent draft failed validation after '+n+' attempt'+(n===1?'':'s')+'. '+
        (repeated?'The same errors recurred. ':'')+diagnostics.join('\n')};
  }
}
