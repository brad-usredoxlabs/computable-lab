#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';
import { readCll, ReadError } from '../src/cll/read.ts';
import { inspectObjective, ResolutionError, planDiagnostics } from '../src/cll/resolve.ts';
import { CatalogError } from '../src/cll/catalog.ts';
import { CllSyntaxError, formatCll, parseCll } from '../src/cll/index.ts';

const usage = `CLL 0.1 — offline authoring
  cll preview OPERATION [JSON_INPUTS] [--revision HASH]
  cll plate show|inspect|diff  (see cll plate --help)
  cll console [--profile offline|fixture] [--project STU-fixture] [--fixture]
  cll migrate [--format json] PATH
  cll propose --fixture PATH
  cll qualify [--disposable] [--format json]
  cll init PATH
  cll fmt [--check | --write] PATH
  Use INSERT [PROVISIONAL] INTO type (fields) VALUES (expressions) [AS name] [RETURNING fields] for read-only record plans.
  cll check [--syntax-only | --fixture] [--format json] PATH
  cll explain intent|plan [--name DESIGN] [--fixture] PATH
  cll show facts|requirements|assumptions|unresolved|conflicts|dependencies|provisional|changes [--name DESIGN] [--fixture] PATH
  cll bind PATH --answer 'BIND design_name.slot = value;' --out NEW_PATH [--revision ID] [--fixture]
  Semantic commands also accept --format json, --ref alias=key and --bindings PATH.
  Add --include-source to check/show/explain --format json for the local /cll inspector.
  cll export [--format json | yaml] PATH

  cll query [--format json] TEXT
  cll query [--format json] --file PATH

Use - for stdin. Query supports SHOW TYPES, SHOW KINDS, SHOW WRITABLE, DESCRIBE KIND, SHOW COMPONENTS, SHOW OPERATIONS and DESCRIBE TYPE or OPERATION.
Use query --fixture for SELECT, DEFINE VIEW, SHOW FACTS or ASSUMPTIONS FOR name,
and SHOW HISTORY, LINEAGE, COMPOSITION or PROVENANCE OF @alias on synthetic data. No records are resolved or changed.`;

class UsageError extends Error {}
function options() {
  if (process.argv[2] === 'plate') return { command: 'plate', values: {} };
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        profile: { type: 'string' },
        project: { type: 'string' },
        disposable: { type: 'boolean' },
        'include-source': { type: 'boolean' },
        fixture: { type: 'boolean' },
        revision: { type: 'string' },
        name: { type: 'string' },
        answer: { type: 'string' },
        out: { type: 'string' },
        ref: { type: 'string', multiple: true },
        bindings: { type: 'string' },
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
  if (command === 'preview') {
    if (!argument || rest.length>1 || Object.keys(values).some(k=>k!=='revision')) throw new UsageError(usage);
    return { command, path:argument, values, inputs:rest[0] };
  }
  if (command !== 'qualify' && values.disposable) throw new UsageError(usage);
  if (command === 'propose') {
    if (!argument || rest.length || !values.fixture || Object.keys(values).some((k) => k !== 'fixture'))
      throw new UsageError(usage);
    return { command, path: argument, values };
  }
  if (command === 'qualify' || command === 'migrate') {
    if (
      (command === 'qualify' ? argument !== undefined : !argument) ||
      rest.length ||
      Object.keys(values).some((k) => k !== 'format' && k !== 'disposable') ||
      (values.format !== undefined && values.format !== 'json')
    )
      throw new UsageError(usage);
    return { command, path: argument, values };
  }
  const inspection = command === 'show' || command === 'explain';
  const semantic = inspection || command === 'bind' || (command === 'check' && !values['syntax-only']);
  if (command === 'console') {
    if (
      argument !== undefined ||
      Object.keys(values).some((k) => !['profile', 'project', 'fixture', 'ref', 'bindings'].includes(k))
    )
      throw new UsageError(usage);
    if (values.profile !== undefined && !['offline', 'fixture'].includes(values.profile))
      throw new UsageError('Unknown profile. Installed profiles are offline and fixture.');
    if (values.fixture && values.profile === 'offline') throw new UsageError('Conflicting profiles.');
    values.fixture ||= values.profile === 'fixture';
    return { command, values };
  }
  if (
    values.profile !== undefined ||
    values.project !== undefined ||
    (values['include-source'] && (!semantic || command === 'bind' || values.format !== 'json'))
  )
    throw new UsageError(usage);
  if (!semantic && (values.ref || values.bindings || (values.fixture && command !== 'query')))
    throw new UsageError(usage);
  if (values.name !== undefined && !inspection) throw new UsageError(usage);
  if (
    command === 'bind'
      ? !values.answer || !values.out || values.out === '-'
      : values.answer !== undefined || values.out !== undefined || values.revision !== undefined
  )
    throw new UsageError(usage);
  const topic = inspection ? argument?.toUpperCase() : undefined;
  if (
    inspection &&
    !(command === 'explain'
      ? ['INTENT', 'PLAN'].includes(topic)
      : [
          'FACTS',
          'UNRESOLVED',
          'CONFLICTS',
          'DEPENDENCIES',
          'PROVISIONAL',
          'CHANGES',
          'ASSUMPTIONS',
          'REQUIREMENTS',
        ].includes(topic))
  )
    throw new UsageError(usage);

  if (values.file && (command !== 'query' || argument !== undefined || values.file.length !== 1))
    throw new UsageError('Use query TEXT or query --file PATH.');
  const path = inspection ? rest.shift() : (values.file?.[0] ?? argument);
  if (
    !['init', 'fmt', 'check', 'export', 'query', 'bind', 'show', 'explain'].includes(command) ||
    !path ||
    rest.length
  )
    throw new UsageError(usage);
  if (values.write && values.check) throw new UsageError('Choose either --write or --check.');
  if ((values.write || values.check) && command !== 'fmt')
    throw new UsageError('Only fmt accepts --check or --write.');
  if ((values.write || command === 'init') && path === '-') throw new UsageError('A named file is required.');

  if (command !== 'check' && values['syntax-only']) throw new UsageError('Only check accepts --syntax-only.');
  if (
    values.format !== undefined &&
    !(['check', 'query', 'show', 'explain', 'bind'].includes(command) && values.format === 'json') &&
    !(command === 'export' && ['json', 'yaml'].includes(values.format))
  )
    throw new UsageError('Unsupported format for ' + command);
  return { command, path, values, semantic, topic };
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
    if (kind === 'writable') {
      for(const c of entries)console.log(c.name, '· INSERT',Object.keys(c.fields).join(', '),'· UPDATE',c.update.join(', '));
      continue;
    }
    if (kind === 'kind') {
      for (const k of entries) {
        console.log(k.kind,'→',k.table,k.terms.join(', '));
        if(k.fields) {
          console.log(k.meaning);
          if (k.write) console.log('Reviewed writes',JSON.stringify(k.write));
          console.log('Fields',Object.keys(k.fields).join(', '));
          if(k.statuses) console.log('Status',k.statuses.join(', '));
          for(const link of k.relationships)console.log(link.from+'.'+link.field,'→',link.to+'.'+link.key);
        }
      }
      continue;
    }
    if (kind === 'component') {
      for (const c of entries)
        console.log(c.id, c.source, c.version, c.operations.map(o => o.id + ' (' + o.acceptance + ')').join(', '));
      continue;
    }
    for (const { name, source, version, details, schemaRef } of entries) {
      console.log([kind.toUpperCase(), name, source, 'v' + version].join('  '));
      if (!details) continue;
      if (schemaRef) console.log('  ' + schemaRef);
      if (kind === 'type') {
        if (details.creation)
          console.log('  INSERT · plan only · access not evaluated ·', details.creation.fields.join(', '));
        if (details.provisional) console.log('  Provisional concept · design only · requires a host grant');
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
        if (details.layoutProjection) console.log('  Draft layout  ' + details.layoutProjection);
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
        for (const [key, rule] of Object.entries(details.parameters ?? {})) {
          const constraint = details.constraints?.[key];
          console.log(
            '  ',
            key,
            [
              constraint && 'constraint ' + constraint,
              rule.responsibility,
              rule.unit,
              rule.calculation,
              rule.dependsOn && 'depends on ' + rule.dependsOn.join(', '),
              rule.suggestions?.join(' / '),
            ]
              .filter(Boolean)
              .join(' · '),
          );
        }
        if (!details.arguments) console.log('  No published argument contract.');
      }
    }
  }
}
function checkResult(
  ok,
  diagnostics = [],
  results = ok ? [{ check: 'syntax-only' }] : [],
  complete = ok,
  document,
) {
  console.log(
    JSON.stringify({
      version: '0.1',
      document,
      status: ok ? 'ok' : 'error',
      complete,
      results,
      diagnostics,
    }),
  );
}

function printInspection(result, source) {
  const bytes = Buffer.from(source);
  const authored = ({ span }) => bytes.subarray(span.start, span.end).toString().trim();
  const { topic, objective, entries } = result;
  console.log(topic, objective);
  if (['PROVISIONAL', 'DEPENDENCIES', 'CHANGES'].includes(topic)) {
    console.log(JSON.stringify(entries, null, 2));
    return;
  }
  if (topic === 'PLAN') {
    const { plan, artifact } = entries;
    if (plan.purpose === 'record-proposal') {
      console.log(
        plan.operation,
        plan.change ? '' : 'INTO',
        plan.target,
        plan.change ? '· plan only · no changes applied' : '· plan only · no record created',
      );
      if (plan.change)
        console.log('Target', plan.change.record.value, 'expected revision', plan.change.expected);
      for (const item of plan.obligations)
        console.log(item.field, item.status, JSON.stringify(plan.supplied[item.field]) ?? item.reason);
      for (const field of plan.returning) console.log('RETURNING', field.name, field.status);
      console.log('Scope', plan.scope, '· host checks pending', plan.gates.join(', '));
      console.log('Duplicate check pending', plan.duplicates.keys.join(', '));
      return;
    }
    console.log(plan.operation, plan.implementation?.pipeline ?? 'No implementation');
    const { readiness, layout, resources, derivations, stageBlockers } = plan.review;
    console.log(
      Object.entries(readiness)
        .map(([key, ready]) => key + (ready ? ' ready' : ' blocked'))
        .join(' · '),
    );
    if (layout)
      console.log(
        'Draft layout',
        layout.rows + ' × ' + layout.columns,
        layout.pointColumns ? '· point columns ' + layout.pointColumns.join(', ') : '· No wells assigned',
      );
    else if (plan.review.layoutProjection) console.log('Layout pending', stageBlockers.layout.join(' '));
    for (const r of resources) console.log(r.field, r.status, r.format);
    for (const d of derivations) console.log(d.field, d.formula, '=', d.result.display, d.unit);
    for (const item of plan.obligations) console.log(item.id, item.status, item.reason ?? '');
    if (artifact) {
      console.log(
        'Review required ·',
        artifact.events.length,
        artifact.events.length === 1 ? 'event · unapplied' : 'events · unapplied',
      );
      for (const event of artifact.events)
        console.log(event.eventId, event.event_type, JSON.stringify(event.details));
      for (const warning of new Set(artifact.warnings)) console.log('Compiler warning', warning);
    } else console.log('Preview blocked', entries.code);
    return;
  }
  if (topic === 'INTENT') {
    if (result.project) console.log('Project', authored(result.project));
    for (const n of result.navigation) console.log('Unapplied', authored(n));
    console.log(authored(entries.design));
    for (const b of entries.bindings) console.log(authored(b));
    if (entries.unresolved.length)
      printInspection({ ...result, topic: 'UNRESOLVED', entries: entries.unresolved }, source);
    return;
  }
  if (!entries.length) console.log('None.');
  for (const entry of entries) {
    if (topic === 'FACTS') console.log(entry.field, entry.basis, authored(entry.requirement ?? entry.value));
    else if (topic === 'REQUIREMENTS')
      console.log(
        entry.field ?? authored(entry.requirement),
        entry.satisfied === null ? 'unverified' : entry.satisfied ? 'supplied' : 'unresolved',
      );
    else console.log(entry.slot, '(' + entry.expected + ')', entry.reason, entry.next);
  }
}
async function designCommand(command, source, values, topic, pinnedContext) {
  if (!source.trim()) throw new UsageError('Expected CLL source.');
  const { resolutionContext, resolveSource, bindSource, identifySource } = await import(
    './cll-resolution.mjs'
  );
  const context = pinnedContext ?? resolutionContext(values);
  if (values['include-source'])
    reportDocument = {
      source,
      ...identifySource(source, context),
      context: context.revision,
      profile: values.fixture ? 'fixture' : 'offline',
    };
  let result;
  if (command === 'bind') {
    const revision = values.revision ?? resolveSource(source, context).revision;
    const edit = bindSource(source, context, values.answer, revision);
    source = edit.source;
    result = edit.result;
  } else result = resolveSource(source, context);
  let diagnostics = result.diagnostics;
  let results = [result];
  if (topic) {
    const objective =
      values.name === undefined
        ? result.objectives.length === 1
          ? result.objectives[0]
          : null
        : result.objectives.find((o) => o.objective === values.name);
    if (!objective) throw new UsageError('Select one declared objective with --name.');
    diagnostics = diagnostics.filter(
      (d) => d.objective === objective.objective || (d.slot === 'project' && d.code === 'CLL_REFERENCE'),
    );
    results = [
      {
        topic,
        objective: objective.objective,
        statement: objective.statement,
        revision: result.revision,
        context: result.context,
        project: result.project,
        projectBinding: result.projectBinding,
        navigation: result.navigation,
        entries: inspectObjective(objective, topic),
      },
    ];
  }
  let planExit = 0;
  if (topic === 'PLAN') {
    const out = results[0];
    const plan = out.entries;
    diagnostics = [...diagnostics, ...planDiagnostics(plan, result.revision)];
    if (plan.purpose === 'record-proposal') {
      out.entries = {
        plan,
        applied: false,
        complete: false,
        code: plan.ready ? 'CLL_PROPOSAL_ONLY' : 'CLL_INCOMPLETE',
      };
      if (!plan.ready || diagnostics.length) planExit = 3;
    } else if (plan.ready && !diagnostics.length && values.fixture) {
      const { fixturePreview } = await import('./cll-preview.mjs');
      out.entries = await fixturePreview(result, out.objective, context);
    } else
      out.entries = {
        plan,
        applied: false,
        complete: false,
        code: plan.ready && !diagnostics.length ? 'CLL_NO_PREVIEW_HOST' : 'CLL_INCOMPLETE',
      };
    if (plan.purpose !== 'record-proposal' && !out.entries.complete) {
      planExit = 3;
      if (out.entries.code !== 'CLL_INCOMPLETE') {
        const code = out.entries.code;
        planExit =
          code === 'CLL_STALE' ? 4 : code === 'CLL_COMPILER_ERROR' || code === 'CLL_NO_PREVIEW_HOST' ? 5 : 1;
        diagnostics.push({
          code,
          objective: out.objective,
          revision: result.revision,
          severity: 'error',
          reason: 'No verified event preview was produced.',
        });
      }
    }
  }
  const errors = diagnostics.some((d) => d.severity === 'error');
  if (command === 'bind' && !errors) {
    writeFileSync(values.out, source, { flag: 'wx', mode: 0o600 });
  }
  if (structuredOutput) checkResult(!errors, diagnostics, results, !diagnostics.length, reportDocument);
  else if (topic) printInspection(results[0], source);
  else {
    for (const o of result.objectives)
      console.log(
        o.objective,
        'revision',
        o.revision,
        '—',
        o.design.kind === 'insert'
          ? (o.design.provisional ? 'INSERT PROVISIONAL INTO ' : 'INSERT INTO ') + o.design.target.name
          : o.design.operation.name,
      );
    for (const d of result.diagnostics)
      console.log(d.objective + '.' + d.slot, '(' + d.expected + ')', d.reason, d.next);
    if (result.complete) console.log('Declaration resolved. No plan or effects were generated.');
    if (command === 'bind' && !errors) console.log('Saved', values.out);
  }
  return planExit >= 4
    ? planExit
    : errors
      ? 1
      : planExit || (command === 'check' && !result.complete ? 3 : 0);
}
async function queryCommand(ast, values) {
  if (values.fixture) {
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
  } else {
    const { queryPublicCatalog } = await import('./cll-catalog.mjs');
    const results = queryPublicCatalog(ast);
    if (structuredOutput) checkResult(true, [], results);
    else printCatalog(results);
  }
}
let reportDocument;
let structuredOutput =
  process.argv.includes('--format=json') ||
  process.argv.some((x, i) => x === '--format' && process.argv[i + 1] === 'json');
try {
  const { command, path, values, help, semantic, topic, inputs } = options();
  structuredOutput =
    ['query', 'check', 'bind', 'show', 'explain', 'qualify', 'migrate'].includes(command) &&
    values.format === 'json';
  if (command === 'preview') {
    const { installedBundles } = await import('../src/compiler/bundles.ts');
    let data;
    try { data=inputs===undefined?undefined:JSON.parse(inputs); }
    catch { throw new UsageError('Expected JSON inputs.'); }
    const result=await installedBundles().request({operation:path,inputs:data,revision:values.revision});
    console.log(JSON.stringify(result));
    if(result.diagnostics)process.exitCode=1;
  } else if (command === 'plate') {
    const { plateCommand } = await import('./cll-plate.mjs');
    try { await plateCommand(process.argv.slice(3)); }
    catch (error) { throw new UsageError(error.message.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')); }
  } else if (help) console.log(help);
  else if (command === 'qualify') {
    const { qualify, markdown } = await import('./cll-qualify.mjs');
    const report = await qualify({ disposable: values.disposable });
    if (structuredOutput) checkResult(report.passed, report.failures, [report], report.passed);
    else console.log(markdown(report));
    if (!report.passed) process.exitCode = 1;
  } else if (command === 'console') {
    const { runConsole } = await import('./cll-console.mjs');
    process.exitCode = await runConsole(values, { designCommand, queryCommand });
  } else if (command === 'init') {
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
    if (command === 'propose') {
      const { createJiti } = await import('jiti');
      const loader = createJiti(import.meta.url, { fsCache: false });
      const { proposeRows } = await loader.import('../src/cll/proposal.ts');
      const { intakeFixture } = await loader.import('../src/cll/intakeFixture.ts');
      const { fixture } = await import('./cll-fixture.mjs');
      const { resolutionContext } = await import('./cll-resolution.mjs');
      console.log(
        JSON.stringify(proposeRows(source, resolutionContext(), fixture, intakeFixture(source)), null, 2),
      );
    } else if (command === 'migrate') {
      const { legacyReader } = await import('./cll-legacy.mjs');
      const review = (await legacyReader())(source);
      if (structuredOutput) checkResult(true, review.issues, [review], false);
      else {
        console.log('Review required · original SHA-256', review.original.sha256);
        for (const action of review.actions)
          console.log(
            action.index + 1,
            action.candidate ?? 'No projection for ' + action.operation,
            JSON.stringify(action.fields),
          );
        for (const issue of review.issues) console.log(issue.path, issue.code);
        console.log('No events generated. The original file is unchanged.');
      }
      process.exitCode = 3;
    } else if (semantic) process.exitCode = await designCommand(command, source, values, topic);
    else if (command === 'fmt') {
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
      if (command === 'query') await queryCommand(ast, values);
      else if (command === 'export') {
        if (values.format === 'yaml') process.stdout.write(stringify(ast));
        else console.log(JSON.stringify(ast, null, 2));
      } else if (structuredOutput) checkResult(true);
      else console.log('Valid CLL syntax. References and readiness were not checked.');
    }
  }
} catch (error) {
  const syntax = error instanceof CllSyntaxError;
  const invalidUtf8 = error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA';
  const catalog =
    error instanceof ResolutionError || error instanceof CatalogError || error instanceof ReadError;
  const diagnostic = catalog
    ? { code: error.code, message: error.message, span: error.span }
    : syntax
      ? error.diagnostic
      : {
          code: error instanceof UsageError ? 'CLL_USAGE' : invalidUtf8 ? 'CLL_UTF8' : 'CLL_IO',
          message: error.message,
        };
  if (reportDocument) diagnostic.revision = reportDocument.revision;
  if (structuredOutput) checkResult(false, [diagnostic], [], false, reportDocument);
  else
    console.error(
      syntax
        ? `${diagnostic.line}:${diagnostic.column} [${diagnostic.code}] ${diagnostic.message}`
        : error.message,
    );
  process.exitCode =
    error instanceof UsageError
      ? 2
      : catalog && ['CLL_UNAVAILABLE', 'CLL_STALE'].includes(error.code)
        ? 4
        : syntax || invalidUtf8 || catalog
          ? 1
          : 5;
}
