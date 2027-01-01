// Shared by the offline CLL CLI and the server. No app, actor, store or UI dependencies.
import { createHash } from 'node:crypto';
import { nativeDeclarations, packageIds } from '../../component-files.mjs';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { z } from 'zod';

const root = fileURLToPath(new URL('../../../components/', import.meta.url));
const text = z.string().trim().min(1).max(300);
const name = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,55}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k));
const file = z.string().regex(/^(?:[a-z][a-z0-9-]*\/)*[a-z][a-z0-9-]*\.yaml$/);
const manifest = z.strictObject({
  format: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  owner: text,
  title: text,
  description: text,
  terms: z.array(text).max(20),
  operations: z
    .array(
      z.strictObject({
        name: name.refine((s) => s.startsWith('bundle_') && s.length > 7),
        inputs: file,
        outputs: file,
        rules: file,
        handler: z.literal('handler.mjs').optional(),
      }),
    )
    .min(1)
    .max(32),
});
const field = z.strictObject({
  type: z.enum(['number', 'integer', 'string', 'boolean']),
  label: text,
  unit: text.optional(),
});
const fields = z.record(name, field).refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 32);
type Fields = z.infer<typeof fields>;
const scalar = z.union([z.number(), z.boolean(), z.string().max(1024)]);
const values = z.record(name, scalar);
type Values = z.infer<typeof values>;
const operand = z.union([name, z.number()]);
const rules = z.strictObject({
  constraints: z
    .array(
      z.strictObject({
        left: operand,
        test: z.enum(['gt', 'gte', 'lt', 'lte', 'eq', 'ne']),
        right: operand,
        code: name,
        message: text,
      }),
    )
    .max(64)
    .default([]),
  steps: z
    .array(
      z.strictObject({
        as: name,
        op: z.enum(['add', 'subtract', 'multiply', 'divide']),
        left: operand,
        right: operand,
      }),
    )
    .max(64)
    .default([]),
  bindings: z.record(name, name),
});
type Rules = z.infer<typeof rules>;
export const previewRequest = z.strictObject({
  operation: name.optional(),
  inputs: values.optional(),
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
export const previewHelp =
  'List installed bundle operations with no arguments or inspect one by operation name. Supply inputs to preview it, optionally pinned to the returned revision. No records are read or saved.';
const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');

function checkRules(input: Fields, output: Fields, program: Rules, native: boolean) {
  const known = new Map(Object.entries(input).map(([k, v]) => [k, v.type]));
  function numeric(value: number | string) {
    if (typeof value === 'string' && !['number', 'integer'].includes(known.get(value) ?? ''))
      throw Error('Unknown or nonnumeric operand: ' + value);
  }
  for (const rule of program.constraints) {
    numeric(rule.left);
    numeric(rule.right);
  }
  for (const step of program.steps) {
    numeric(step.left);
    numeric(step.right);
    if (known.has(step.as)) throw Error('Duplicate binding: ' + step.as);
    known.set(step.as, 'number');
  }
  if (!Object.keys(program.bindings).length) throw Error('Missing bindings');
  for (const [key, source] of Object.entries(program.bindings)) {
    const type = known.get(source);
    if (!type) throw Error('Unknown source: ' + source);
    if (
      !native &&
      (!Object.hasOwn(output, key) ||
        (output[key]!.type !== type &&
          !(['integer', 'number'].includes(type) && ['integer', 'number'].includes(output[key]!.type))))
    )
      throw Error('Incompatible output: ' + key);
  }
  if (!native && Object.keys(output).length !== Object.keys(program.bindings).length)
    throw Error('Incomplete output bindings');
}

function invalid(fields: Fields, data: Values) {
  const errors: string[] = [];
  for (const [key, spec] of Object.entries(fields)) {
    const value = data[key];
    if (spec.type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== spec.type)
      errors.push(key + ' requires ' + spec.type);
  }
  for (const key of Object.keys(data))
    if (!Object.hasOwn(fields, key)) errors.push('Unexpected field: ' + key);
  return errors;
}

function compile(program: Rules, input: Values) {
  const env = { ...input };
  const number = (key: number | string) => (typeof key === 'number' ? key : (env[key] as number));
  const diagnostics: { code: string; message: string }[] = [];
  for (const { left, right, test, code, message } of program.constraints) {
    const a = number(left),
      b = number(right);
    if (!{ gt: a > b, gte: a >= b, lt: a < b, lte: a <= b, eq: a === b, ne: a !== b }[test])
      diagnostics.push({ code, message });
  }
  if (diagnostics.length) return { diagnostics };
  for (const step of program.steps) {
    const a = number(step.left),
      b = number(step.right);
    const value = { add: a + b, subtract: a - b, multiply: a * b, divide: a / b }[step.op];
    if (!Number.isFinite(value))
      return { diagnostics: [{ code: 'arithmetic', message: 'Non-finite result for ' + step.as }] };
    env[step.as] = value;
  }
  return { bound: Object.fromEntries(Object.entries(program.bindings).map(([k, v]) => [k, env[v]!])) };
}

// The operator installs code in a trusted directory. Requests never supply paths.
// Read the exact implementation bytes used for the revision before any invocation.
function bundle(directory: string, id: string) {
  function read(path: string) {
    let current = join(directory, id);
    for (const part of path.split('/')) {
      current = join(current, part);
      if (lstatSync(current).isSymbolicLink()) throw Error('Bundle links are not allowed');
    }
    const stat = lstatSync(current);
    if (!stat.isFile() || stat.size > 65536) throw Error('Invalid bundle file: ' + path);
    return readFileSync(current, 'utf8');
  }
  const yaml = (path: string): unknown => parse(read(path), { maxAliasCount: 0 });
  const { operations, ...metadata } = manifest.parse(yaml('component.yaml'));
  if (metadata.id !== id) throw Error('Component directory and ID differ');
  return operations.map((op) => {
    const inputs = fields.parse(yaml(op.inputs)),
      outputs = fields.parse(yaml(op.outputs));
    const program = rules.parse(yaml(op.rules));
    const source = op.handler ? read(op.handler) : undefined;
    if (op.handler && !source?.trim()) throw Error('Empty handler');
    checkRules(inputs, outputs, program, !!op.handler);
    const declaration = {
      ...metadata,
      operation: op.name,
      inputs,
      outputs,
      rules: program,
      implementation: source ? 'module' : 'declarative',
      executionAuthorized: false as const,
    };
    const revision = hash(JSON.stringify([declaration, source]));
    const contract = { ...declaration, revision };
    async function preview(input: Values) {
      const result = compile(program, input);
      if (!result.bound) return result;
      let output: unknown = result.bound;
      if (source) {
        const module = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
        output = await module.default(Object.freeze(result.bound), op.name);
      }
      const parsed = values.parse(output);
      if (invalid(outputs, parsed).length) throw Error('Invalid handler output');
      return { output: parsed };
    }
    return { contract, preview };
  });
}
export type BundleContract = ReturnType<typeof bundle>[number]['contract'];

export function loadBundles(directory = root) {
  const entries = new Map<string, ReturnType<typeof bundle>[number]>();
  for (const id of packageIds(directory)) {
    if (!existsSync(join(directory, id, 'component.yaml'))) continue;
    try {
      for (const entry of bundle(directory, id)) {
        const key = entry.contract.operation;
        if (entries.has(key)) throw Error('Duplicate operation: ' + key);
        entries.set(key, entry);
      }
    } catch (error) {
      throw Error('Invalid component ' + id + ': ' + (error as Error).message);
    }
  }
  return {
    list: () => Array.from(entries.values(), (e) => structuredClone(e.contract)),
    async request(raw: unknown) {
      const request = previewRequest.safeParse(raw);
      const failure = (code: string, message: string) => ({
        executionAuthorized: false,
        diagnostics: [{ code, message }],
      });
      if (!request.success)
        return failure(
          'invalid_request',
          'Expected an operation, optional revision and optional scalar inputs.',
        );
      const { operation, inputs, revision } = request.data;
      if (!operation) {
        if (inputs || revision) return failure('invalid_request', 'An operation name is required.');
        return { executionAuthorized: false, operations: Array.from(entries.keys()) };
      }
      const entry = entries.get(operation);
      if (!entry) return failure('unknown_operation', 'Unknown bundle operation.');
      if (revision && revision !== entry.contract.revision)
        return failure('stale_revision', 'Inspect the current operation before retrying.');
      if (!inputs) return structuredClone(entry.contract);
      const errors = invalid(entry.contract.inputs, inputs);
      if (errors.length) return failure('invalid_inputs', errors.join('. '));
      try {
        const inputHash = hash(
          JSON.stringify(
            Object.keys(inputs)
              .sort()
              .map((key) => [key, inputs[key]]),
          ),
        );
        return {
          operation,
          revision: entry.contract.revision,
          inputHash,
          executionAuthorized: false,
          ...(await entry.preview(inputs)),
        };
      } catch {
        return failure('implementation_failed', 'The implementation failed or returned an invalid result.');
      }
    },
  };
}

let installed: ReturnType<typeof loadBundles> | undefined;
export const installedBundles = () => (installed ??= loadBundles());

// Public declaration metadata only. Live installation, consent and qualification
// are checked separately by the controller, including for an unchanged revision.
const nativeSummary = z.object({
  owner: text,
  implemented: z.boolean(),
  discovery: z.object({
    title: text,
    version: text,
    operations: z.array(z.object({ id: text, acceptance: text })).optional(),
  }),
});
type InventoryEntry = {
  id: string;
  owner: string;
  title: string;
  version: string;
  source: 'native' | 'reserved' | 'preview';
  operations: Array<{ id: string; acceptance: string; revision?: string }>;
  revision: string;
  executionAuthorized: false;
};

export function componentInventory() {
  const entries = new Map<string, InventoryEntry>();
  for (const [id, spec] of Object.entries(nativeDeclarations())) {
    const { owner, implemented, discovery } = nativeSummary.parse(spec);
    const { title, version, operations = [] } = discovery;
    entries.set(id, {
      id,
      owner,
      title,
      version,
      source: implemented ? 'native' : 'reserved',
      operations,
      revision: hash(JSON.stringify([id, spec])),
      executionAuthorized: false,
    });
  }
  for (const { id, owner, title, version, operation, revision } of installedBundles().list()) {
    const entry: InventoryEntry = entries.get(id) ?? {
      id,
      owner,
      title,
      version,
      source: 'preview',
      operations: [],
      revision: '',
      executionAuthorized: false,
    };
    if (
      entry.owner !== owner ||
      entry.source === 'reserved' ||
      entry.operations.some((o) => o.id === operation)
    )
      throw Error('Conflicting preview declaration for ' + id + '/' + operation);
    entry.operations.push({ id: operation, acceptance: 'preview', revision });
    // The combined revision is for discovery only. Preview calls pin their own operation revision.
    entry.revision = hash(JSON.stringify([entry.revision, revision]));
    entries.set(id, entry);
  }
  return [...entries.values()].sort((a, b) => a.id.localeCompare(b.id));
}
