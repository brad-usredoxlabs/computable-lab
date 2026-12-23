#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';
import { readCll, ReadError } from '../src/cll/read.ts';
import { CatalogError } from '../src/cll/catalog.ts';
import { CllSyntaxError, formatCll, parseCll } from '../src/cll/index.ts';

const usage = `CLL 0.1 — offline authoring
  cll init PATH
  cll fmt [--check | --write] PATH
  cll check --syntax-only [--format json] PATH
  cll export [--format json | yaml] PATH

  cll query [--format json] TEXT
  cll query [--format json] --file PATH

Use - for stdin. Query supports SHOW TYPES, SHOW OPERATIONS and DESCRIBE TYPE or OPERATION.
Use query --fixture for SELECT, DEFINE VIEW, SHOW FACTS or ASSUMPTIONS FOR name,
and SHOW LINEAGE, COMPOSITION or PROVENANCE OF @alias on synthetic data. No records are resolved or changed.`;

class UsageError extends Error {}
function options() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        fixture: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean' },
        check: { type: 'boolean' },
        write: { type: 'boolean' },
        'syntax-only': { type: 'boolean' },
        format: { type: 'string' },
        file: { type: 'string', multiple: true },
      },
    });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const {
    values,
    positionals: [command, argument, ...rest],
  } = parsed;
  if (values.help || values.version) return { help: values.help ? usage : 'cll 0.1' };
  if (values.fixture && command !== 'query') throw new UsageError('Only query accepts --fixture.');
  if (values.file && (command !== 'query' || argument !== undefined || values.file.length !== 1))
    throw new UsageError('Use query TEXT or query --file PATH.');
  const path = values.file?.[0] ?? argument;
  if (!['init', 'fmt', 'check', 'export', 'query'].includes(command) || !path || rest.length)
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
    !(['check', 'query'].includes(command) && values.format === 'json') &&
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
function printCatalog(results) {
  for (const { kind, entries } of results) {
    for (const { name, source, version, details, schemaRef } of entries) {
      console.log([kind.toUpperCase(), name, source, 'v' + version].join('  '));
      if (!details) continue;
      if (schemaRef) console.log('  ' + schemaRef);
      if (kind === 'type') {
        for (const p of details.properties) {
          const range = p.cardinality.min + '..' + (p.cardinality.max ?? '*');
          console.log(
            '  ' +
              p.name +
              '  ' +
              p.type +
              '  ' +
              range +
              (p.projection ? '  ' + p.projection.availability : ''),
          );
        }
        for (const r of details.relations)
          console.log(
            '  ' + r.id + '  ' + r.from.join(', ') + ' → ' + r.to.join(', ') + '  ' + r.availability,
          );
        for (const group of details.unitsByDimension)
          console.log('  ' + group.dimension + '  ' + group.units.join(', '));
        if (!details.graphMapping) console.log('  No published graph mapping.');
      } else {
        if (details.class) console.log('  ' + details.class);
        if (details.primitive) console.log('  Primitive  ' + details.primitive);
        for (const a of details.arguments ?? [])
          console.log(
            '  ' +
              a.name +
              '  ' +
              a.kind +
              '  ' +
              (a.required ? 'required' : 'optional') +
              (a.domain ? '  ' + a.domain : ''),
          );
        if (!details.arguments) console.log('  No published argument contract.');
      }
    }
  }
}
function checkResult(ok, diagnostics = [], results = ok ? [{ check: 'syntax-only' }] : [], complete = ok) {
  console.log(
    JSON.stringify({
      version: '0.1',
      status: ok ? 'ok' : 'error',
      complete,
      results,
      diagnostics,
    }),
  );
}

let structuredOutput = false;
try {
  const { command, path, values, help } = options();
  structuredOutput = ['query', 'check'].includes(command) && values.format === 'json';
  if (help) console.log(help);
  else if (command === 'init') {
    writeFileSync(path, '-- Inspect the available scientific vocabulary.\nSHOW TYPES;\nSHOW OPERATIONS;\n', {
      flag: 'wx',
      mode: 0o600,
    });
  } else {
    const source =
      command === 'query' && !values.file
        ? path
        : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
            readFileSync(path === '-' ? 0 : path),
          );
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
      if (command === 'query' && values.fixture) {
        const { fixture } = await import('./cll-fixture.mjs');
        const { stateReader } = await import('../src/cll/state.ts');
        const { publication } = await import('./cll-state-fixture.mjs');
        const { results, complete } = readCll(ast, { ...fixture, state: stateReader(publication) });
        const diagnostics = complete
          ? []
          : [{ code: 'CLL_UNKNOWN', message: 'Some predicates or evidence were unresolved.' }];
        if (structuredOutput) checkResult(true, diagnostics, results, complete);
        else {
          for (const result of results) {
            if (result.kind === 'inspection') {
              console.log(result.topic, result.snapshot, result.complete ? 'complete' : 'incomplete');
              for (const entry of result.entries) console.log(JSON.stringify(entry, null, 2));
              if (result.gaps.length) console.log('Gaps', result.gaps.join(', '));
              continue;
            }
            console.log('Snapshot', result.snapshot, result.asOf ?? 'current');
            console.log(result.columns.map((c) => c.name ?? c.type).join('  '));
            for (const row of result.rows)
              console.log(
                row.values.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join('  '),
              );
          }
          if (!complete) console.error(diagnostics[0].message);
        }
      } else if (command === 'query') {
        const { queryPublicCatalog } = await import('./cll-catalog.mjs');
        const results = queryPublicCatalog(ast);
        if (structuredOutput) checkResult(true, [], results);
        else printCatalog(results);
      } else if (command === 'export') {
        if (values.format === 'yaml') process.stdout.write(stringify(ast));
        else console.log(JSON.stringify(ast, null, 2));
      } else if (structuredOutput) checkResult(true);
      else console.log('Valid CLL syntax. References and readiness were not checked.');
    }
  }
} catch (error) {
  const syntax = error instanceof CllSyntaxError;
  const invalidUtf8 = error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA';
  const catalog = error instanceof CatalogError || error instanceof ReadError;
  const diagnostic = catalog
    ? { code: error.code, message: error.message, span: error.span }
    : syntax
      ? error.diagnostic
      : { code: invalidUtf8 ? 'CLL_UTF8' : 'CLL_IO', message: error.message };
  if (structuredOutput) checkResult(false, [diagnostic]);
  else
    console.error(
      syntax
        ? `${diagnostic.line}:${diagnostic.column} [${diagnostic.code}] ${diagnostic.message}`
        : error.message,
    );
  process.exitCode =
    error instanceof UsageError
      ? 2
      : catalog && error.code === 'CLL_UNAVAILABLE'
        ? 4
        : syntax || invalidUtf8 || catalog
          ? 1
          : 5;
}
