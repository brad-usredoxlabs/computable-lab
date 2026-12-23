// One-way inspection only. Never dispatch, bind a label to inventory, or write the input.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { parseDocument } from 'yaml';
import { ResolutionError } from '../src/cll/resolve.ts';
import { resolveSource, resolutionContext } from './cll-resolution.mjs';

const loader = createJiti(import.meta.url, { fsCache: false });
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The legacy schema loader is cwd-relative. This is only used in a serial CLI process.
export async function legacyReader(context = resolutionContext()) {
  const { parseScientistIntent } = await loader.import(
    '../src/compiler/scientistIntent/parseScientistIntent.ts',
  );
  return (source) => {
    const original = { format: 'scientist-intent', source, sha256: sha256(source) };
    const cwd = process.cwd();
    let doc, raw;
    try {
      process.chdir(fileURLToPath(new URL('../', import.meta.url)));
      doc = parseDocument(source);
      if (doc.errors.length || doc.warnings.length) throw Error();
      raw = doc.toJS({ maxAliasCount: 0 });
      // Validate with the installed vocabulary, but inspect the original keys before normalization.
      parseScientistIntent(source);
    } catch {
      throw new ResolutionError(
        'CLL_LEGACY_INVALID',
        'Expected a valid scientist-intent document without aliases.',
        { start: 0, end: Buffer.byteLength(source) },
      );
    } finally {
      process.chdir(cwd);
    }
    const issues = [];
    const review = (path, code) => issues.push({ path, code });
    if (raw.actions.length > 1) review('actions', 'CLL_LEGACY_ORDER');
    for (const key of Object.keys(raw)) {
      if (key === 'actions' || key === 'intentId' || (key === 'unresolved' && raw.unresolved.length === 0))
        continue;
      review(key, key === 'unresolved' ? 'CLL_LEGACY_UNRESOLVED' : 'CLL_LEGACY_METADATA');
    }
    const actions = raw.actions.map((action, index) => {
      const path = 'actions[' + index + ']';
      const operation = action.action;
      const contract = context.operations.get(operation);
      review(path, 'CLL_LEGACY_STATE_OR_CHANGE');
      if (!contract) review(path, 'CLL_LEGACY_OPERATION');
      const fields = [];
      let unsupported = !contract;
      for (const [field, value] of Object.entries(action)) {
        if (field === 'action') continue;
        const type = contract?.args.get(field) ?? contract?.constraints.get(field);
        const key = path + '.' + field;
        let expression = null;
        if (!type) {
          unsupported = true;
          review(key, 'CLL_LEGACY_FIELD');
        } else {
          const token = doc.getIn(['actions', index, field], true)?.source;
          if (type === 'scalar' && ['string', 'boolean'].includes(typeof value))
            expression = JSON.stringify(value);
          else if (
            ['scalar', 'quantity', 'factor', 'positive_integer'].includes(type) &&
            typeof value === 'number' &&
            typeof token === 'string' &&
            /^[0-9]+(?:\.[0-9]+)?$/.test(token)
          )
            expression = token;
          else {
            expression = '?legacy_' + field;
            review(key, typeof value === 'string' ? 'CLL_LEGACY_LABEL' : 'CLL_LEGACY_SHAPE');
          }
        }
        fields.push({ field, value, expression });
      }
      // Separate fragments avoid implying that independent DESIGNs encode event ordering.
      let candidate = null;
      if (!unsupported) {
        const args = fields.map((f) => f.field + ' = ' + f.expression);
        const text =
          'DESIGN legacy_' +
          (index + 1) +
          ' USING ' +
          operation +
          (args.length ? ' WITH ' + args.join(', ') : '') +
          ';';
        try {
          const result = resolveSource(text, context);
          if (result.diagnostics.some((d) => d.severity === 'error')) review(path, 'CLL_LEGACY_TYPE');
          else candidate = text;
        } catch (e) {
          if (!e.code && !e.diagnostic) throw e;
          review(path, 'CLL_LEGACY_SYNTAX');
        }
      }
      return { index, operation, fields, candidate };
    });
    return {
      version: 1,
      original,
      intentId: raw.intentId,
      context: context.revision,
      actions,
      issues,
      requiresReview: true,
      applied: false,
    };
  };
}
