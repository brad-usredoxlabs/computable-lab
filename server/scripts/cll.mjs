#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';
import { CllSyntaxError, formatCll, parseCll } from '../src/cll/index.ts';

const usage = `CLL 0.1 — offline authoring
  cll init PATH
  cll fmt [--check | --write] PATH
  cll check --syntax-only [--format json] PATH
  cll export [--format json | yaml] PATH

Use - for stdin. No records are resolved and no statements are executed.`;

class UsageError extends Error {}
function options() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean' },
        check: { type: 'boolean' },
        write: { type: 'boolean' },
        'syntax-only': { type: 'boolean' },
        format: { type: 'string' },
      },
    });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const {
    values,
    positionals: [command, path, ...rest],
  } = parsed;
  if (values.help || values.version) return { help: values.help ? usage : 'cll 0.1' };
  if (!['init', 'fmt', 'check', 'export'].includes(command) || !path || rest.length)
    throw new UsageError(usage);
  if (values.write && values.check) throw new UsageError('Choose either --write or --check.');
  if ((values.write || values.check) && command !== 'fmt')
    throw new UsageError('Only fmt accepts --check or --write.');
  if ((values.write || command === 'init') && path === '-') throw new UsageError('A named file is required.');
  if (command === 'check' && !values['syntax-only'])
    throw new UsageError('Use check --syntax-only. Semantic checking is unavailable.');
  if (command !== 'check' && values['syntax-only']) throw new UsageError('Only check accepts --syntax-only.');
  if (
    values.format !== undefined &&
    !(command === 'check' && values.format === 'json') &&
    !(command === 'export' && ['json', 'yaml'].includes(values.format))
  )
    throw new UsageError('Unsupported format for ' + command);
  return { command, path, values };
}

function replace(path, source, formatted) {
  const original = lstatSync(path);
  if (!original.isFile() || original.nlink !== 1)
    throw new Error('Refusing to replace a link or special file.');
  if (source === formatted) return;
  const tmp = join(dirname(path), '.cll-' + randomUUID());
  writeFileSync(tmp, formatted, { mode: 0o600, flag: 'wx' });
  try {
    chmodSync(tmp, original.mode & 0o777);
    const current = lstatSync(path);
    if (original.ino !== current.ino || original.dev !== current.dev || readFileSync(path, 'utf8') !== source)
      throw new Error('Source changed while formatting.');
    renameSync(tmp, path);
  } finally {
    try {
      unlinkSync(tmp);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}
function checkResult(ok, diagnostics = []) {
  console.log(
    JSON.stringify({
      version: '0.1',
      status: ok ? 'ok' : 'error',
      complete: ok,
      results: ok ? [{ check: 'syntax-only' }] : [],
      diagnostics,
    }),
  );
}

let jsonCheck = false;
try {
  const { command, path, values, help } = options();
  jsonCheck = command === 'check' && values.format === 'json';
  if (help) console.log(help);
  else if (command === 'init') {
    writeFileSync(path, '-- Inspect the available scientific vocabulary.\nSHOW TYPES;\nSHOW OPERATIONS;\n', {
      flag: 'wx',
      mode: 0o600,
    });
  } else {
    const bytes = readFileSync(path === '-' ? 0 : path);
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (command === 'fmt') {
      const formatted = formatCll(source);
      if (values.write) replace(path, source, formatted);
      else if (values.check) {
        if (source !== formatted) {
          console.error(path + ' needs formatting.');
          process.exitCode = 1;
        }
      } else process.stdout.write(formatted);
    } else {
      const ast = parseCll(source);
      if (command === 'export') {
        if (values.format === 'yaml') process.stdout.write(stringify(ast));
        else console.log(JSON.stringify(ast, null, 2));
      } else if (jsonCheck) checkResult(true);
      else console.log('Valid CLL syntax. References and readiness were not checked.');
    }
  }
} catch (error) {
  const syntax = error instanceof CllSyntaxError;
  const invalidUtf8 = error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA';
  const diagnostic = syntax
    ? error.diagnostic
    : { code: invalidUtf8 ? 'CLL_UTF8' : 'CLL_IO', message: error.message };
  if (jsonCheck) checkResult(false, [diagnostic]);
  else
    console.error(
      syntax
        ? `${diagnostic.line}:${diagnostic.column} [${diagnostic.code}] ${diagnostic.message}`
        : error.message,
    );
  process.exitCode = error instanceof UsageError ? 2 : syntax || invalidUtf8 ? 1 : 5;
}
