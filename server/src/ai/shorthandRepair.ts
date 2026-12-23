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

export const recoveryMessage = 'I couldn’t prepare a valid preview. Nothing was applied. Choose Retry draft or revise the request.';

export class RepairBudget {
  private seen = new Set<string>();
  get remaining() { return 2 - this.seen.size; }
  reserve(proposal:string, diagnostics:string[]) {
    const key=JSON.stringify([proposal,[...new Set(diagnostics)].sort()]);
    if (!this.remaining || this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }
}

// All objectives in one controller revision share the same allowance.
// Weak keys keep this state off the wire and out of subsequent revisions.
const budgets = new WeakMap<object,RepairBudget>();
export function revisionBudget(job?:object) {
  if(!job) return new RepairBudget();
  let budget=budgets.get(job);
  if(!budget) budgets.set(job,budget=new RepairBudget());
  return budget;
}

export class ShorthandRepair {
  readonly attempts: RejectedDraft[] = [];
  constructor(readonly budget = new RepairBudget()) {}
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
    const retry = canContinue && this.budget.reserve(yaml,diagnostics);
    const guidance = [
      'Change only the rejected fields. Preserve the intentId, all other actions, confirmed answers and quantities. Do not invent missing facts. Ask for clarification if needed.',
      ...new Set(diagnostics),
      ...(n>1 ? ['Review each nested item and required field against the shapes above before submitting.'] : []),
    ].join('\n');
    return {retry, alternate: retry && !this.budget.remaining && alternate && alternate!==model ? alternate : undefined,
      guidance, error:recoveryMessage};
  }
}
