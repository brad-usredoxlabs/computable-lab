import { compareExample } from '../compiler/derive/quantityPolicy.js';
import { z } from 'zod';
import { DerivationEngine, type Quantity } from '../compiler/derive/DerivationEngine.js';
import { StandardOperatorRegistry } from '../compiler/derive/operators.js';
import {
  convertTo,
  dimensionsEqual,
  divideUnits,
  multiplyUnits,
  namedUnitSymbols,
  parseUnit,
} from '../compiler/derive/units.js';
import { invalid } from './KnowledgeRecords.js';

const name = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine((s) => !(s in Object.prototype));
const text = z.string().trim().min(1).max(500);
const unit = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[A-Za-zµμ1]+(?:[*/][A-Za-zµμ1]+)*$/);
// Only advertise symbols that the worksheet grammar accepts.
export const formulaUnitSymbols = Object.freeze(
  [...namedUnitSymbols, 'uL'].filter((symbol) => unit.safeParse(symbol).success),
);
const field = z.object({ name, type: z.literal('quantity'), unit }).strict();
const example = z
  .object({ inputs: z.record(name, z.number().finite()), expected: z.number().finite() })
  .strict();
export const definition = z
  .object({
    name: text,
    description: text.optional(),
    assumptions: z.array(text).max(30).default([]),
    citations: z.array(text).max(30).default([]),
    inputs: z.array(field).min(1).max(32),
    output: field,
    steps: z
      .array(
        z
          .object({ op: z.enum(['sum', 'subtract', 'multiply', 'divide']), lhs: name, rhs: name, into: name })
          .strict(),
      )
      .min(1)
      .max(64),
    examples: z.array(example).min(1).max(20),
  })
  .strict();
export type Formula = z.infer<typeof definition>;
export const publishRequest = z.object({ previous: text.optional(), formula: definition }).strict();
export const binding = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('context'), key: text }).strict(),
  z.object({ kind: z.literal('literal'), value: z.number().finite(), unit }).strict(),
  z.object({ kind: z.literal('parameter'), label: text }).strict(),
  z
    .object({
      kind: z.literal('measurement'),
      id: text,
      row: z.number().int().nonnegative(),
      reviewed: z
        .object({ value: z.number().finite(), unit, well: text, metric: text, eventId: z.string() })
        .strict()
        .optional(),
    })
    .strict(),
  z.object({ kind: z.literal('calculation'), id: text }).strict(),
]);
// A plan is an uncompiled intent. Keep its missing arguments absent until review.
export const plannedSlot = z
  .object({
    shorthand: z.string().trim().min(1).max(32000),
    actionIndex: z.number().int().nonnegative(),
    argument: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
    unit: z.string().min(1).max(40),
  })
  .strict();

export const calculateRequest = z
  .object({
    run: text,
    formula: text,
    target: text,
    eventPlan: plannedSlot.optional(),
    step: z.object({ protocolId: text, revisionId: text, stepId: text }).strict().optional(),
    previous: text.optional(),
    inputs: z.record(name, binding),
  })
  .strict();

function units(s: string) {
  if (!unit.safeParse(s).success || s.split(/[*/]/).some((x) => x in Object.prototype))
    invalid('Unsupported unit ' + s);
  try {
    return parseUnit(s.replace(/μ/g, 'µ').replace(/\buL\b/g, 'µL'));
  } catch {
    return invalid(
      'Unknown unit ' + s + '. Supported symbols include ' + formulaUnitSymbols.join(', ') + '.',
    );
  }
}
export function quantity(input: { value: number; unit: string }, target: string): Quantity {
  const from = units(input.unit),
    to = units(target);
  if (!dimensionsEqual(from, to).ok) invalid('Incompatible units ' + input.unit + ' and ' + target);
  const value = convertTo(input.value, from, to);
  if (!Number.isFinite(value)) invalid('Non-finite quantity');
  return { value, unit: to };
}
export function evaluate(f: Formula, inputs: Record<string, Quantity>) {
  const result = new DerivationEngine(new StandardOperatorRegistry()).run(
    {
      name: f.name,
      inputs: f.inputs,
      output: f.output,
      steps: f.steps,
      id: 'DM-preview',
      kind: 'derivation-model',
      version: 1,
    },
    inputs,
  );
  if (!result.ok) invalid(result.reason);
  const q = result.output as Quantity;
  const value = convertTo(q.value, q.unit, units(f.output.unit));
  if (!Number.isFinite(value)) invalid('Non-finite output');
  return { value, unit: f.output.unit };
}
export function validateFormula(f: Formula) {
  const dimensions = new Map(f.inputs.map((i) => [i.name, units(i.unit)]));
  if (dimensions.size !== f.inputs.length) invalid('Duplicate input');
  const used = new Set<string>();
  for (const { op, lhs, rhs, into } of f.steps) {
    const a = dimensions.get(lhs),
      b = dimensions.get(rhs);
    if (!a || !b || dimensions.has(into)) invalid('Unknown operand or duplicate assignment at ' + into);
    if ((op === 'sum' || op === 'subtract') && !dimensionsEqual(a, b).ok)
      invalid('Incompatible operands at ' + into);
    dimensions.set(into, op === 'multiply' ? multiplyUnits(a, b) : op === 'divide' ? divideUnits(a, b) : a);
    used.add(lhs);
    used.add(rhs);
  }
  const output = dimensions.get(f.output.name);
  if (!output || f.steps.at(-1)?.into !== f.output.name || !dimensionsEqual(output, units(f.output.unit)).ok)
    invalid('Final step must produce the declared output and dimensions');
  if (used.size !== dimensions.size - 1) invalid('Remove unused inputs or steps');
  for (const e of f.examples) {
    if (Object.keys(e.inputs).length !== f.inputs.length) invalid('Example inputs must match formula');
    const inputs = Object.fromEntries(
      f.inputs.map((i) => [i.name, quantity({ value: e.inputs[i.name]!, unit: i.unit }, i.unit)]),
    );
    const { value } = evaluate(f, inputs);
    const check = compareExample(value, e.expected);
    if (!check.matches) {
      const unit = f.output.unit;
      invalid(
        `Example failed. Computed ${check.computed} ${unit}, expected ${check.reference} ${unit} (${check.digits} significant digits).`,
      );
    }
  }
}
