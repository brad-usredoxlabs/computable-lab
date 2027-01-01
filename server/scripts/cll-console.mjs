import { createInterface } from 'node:readline';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { parseCll } from '../src/cll/index.ts';
import { queryPublicCatalog } from './cll-catalog.mjs';
import { bindSource, resolutionContext, resolveSource, identifySource } from './cll-resolution.mjs';
import { ResolutionError } from '../src/cll/resolve.ts';

// Only frame input here. The CLL parser validates each submitted statement.
export function splitLine(line) {
  const parts = [];
  let start = 0,
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (quoted && line[i] === '\\') {
      i++;
      continue;
    }
    if (line[i] === '"') quoted = !quoted;
    if (quoted) continue;
    if (line.startsWith('--', i)) break;
    if (line[i] === ';') {
      parts.push(line.slice(start, i + 1));
      start = i + 1;
    }
  }
  return { parts, rest: line.slice(start) };
}

export function completion() {
  const names = queryPublicCatalog(parseCll('SHOW TYPES; SHOW OPERATIONS;')).flatMap((r) =>
    r.entries.map((e) => e.name),
  );
  const words = [
    ...new Set([
      ...names,
      ...'INSERT UPDATE SET RETIRE HISTORY EXPECT REVISION PROVISIONAL INTO VALUES RETURNING SHOW TYPES OPERATIONS DESCRIBE TYPE OPERATION EXPLAIN INTENT PLAN DESIGN USING BIND SELECT FROM WHERE OPEN USE PROJECT UNRESOLVED ASSUMPTIONS FACTS REQUIREMENTS DEPENDENCIES CHANGES CONFLICTS FOR .load .save .review .quit .diff .reset .help'.split(
        ' ',
      ),
    ]),
  ];
  return (line) => {
    const prefix = line.match(/[.\w]*$/)[0];
    return [words.filter((w) => w.toLowerCase().startsWith(prefix.toLowerCase())), prefix];
  };
}

export async function runConsole(values, { designCommand, queryCommand }) {
  const context = resolutionContext(values);
  if (values.project !== undefined && values.project !== context.project)
    throw new ResolutionError('CLL_UNAVAILABLE', 'Project unavailable in this profile.', {
      start: 0,
      end: 0,
    });
  console.log(
    'CLL 0.1 · server',
    values.fixture ? 'local fixture' : 'offline',
    '· project',
    context.project ?? 'none',
    '· actor local · read-only · .help',
  );
  const terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal,
    completer: completion(),
    crlfDelay: Infinity,
  });
  let source = '',
    baseline = '',
    buffer = '',
    status = 0;
  const priority = [0, 3, 1, 4, 5, 2];
  const record = (code) => {
    if (priority.indexOf(code) > priority.indexOf(status)) status = code;
  };
  const pending = () => buffer.split('\n').some((l) => l.trim() && !l.trim().startsWith('--'));
  const dirty = () => source !== baseline || pending();
  function prompt() {
    if (!terminal) return;
    rl.setPrompt(pending() ? ' ... ' : dirty() ? 'cll* > ' : 'cll> ');
    rl.prompt();
  }
  async function submit(text) {
    const ast = parseCll(text);
    const s = ast.statements[0];
    const designInspection =
      s.kind === 'inspect' && typeof s.target === 'string' && !['TYPE', 'OPERATION'].includes(s.topic);
    const fixtureFacts =
      values.fixture &&
      ['FACTS', 'ASSUMPTIONS'].includes(s.topic) &&
      (!source || !parseCll(source).statements.some((x) => ['design', 'insert', 'update', 'retire'].includes(x.kind)));
    if (designInspection && !fixtureFacts) {
      if (!source) throw new Error('Load or declare a design first.');
      record(
        await designCommand(s.command.toLowerCase(), source, { ...values, name: s.target }, s.topic, context),
      );
      return;
    }
    if (s.kind === 'inspect' || s.kind === 'select' || s.kind === 'view') {
      if (s.kind === 'inspect' && ['TYPE', 'TYPES', 'OPERATION', 'OPERATIONS'].includes(s.topic)) {
        await queryCommand(ast, { fixture: false });
        return;
      }
      if (!values.fixture) throw new ResolutionError('CLL_UNAVAILABLE', 'No read profile selected.', s.span);
      const prefix = source
        ? parseCll(source).statements.filter((x) => ['use', 'view'].includes(x.kind))
        : [];
      await queryCommand({ ...ast, statements: [...prefix, s] }, values);
      if (s.kind === 'view') {
        source += '\n' + text + '\n';
        console.log('Draft revision', identifySource(source, context).revision);
      }
      return;
    }
    const next = source + (source && !source.endsWith('\n') ? '\n' : '') + text + '\n';
    let edit;
    if (s.kind === 'bind' && source) {
      const prior = resolveSource(source, context);
      edit = bindSource(source, context, text, prior.revision);
    }
    const result = edit?.result ?? resolveSource(next, context, true);
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    if (errors.length) {
      for (const d of errors) console.error(d.code, d.slot, d.reason);
      record(1);
      return;
    }
    source = edit?.source ?? next;
    console.log('Draft revision', result.revision);
    if (['insert', 'update', 'retire'].includes(s.kind))
      console.log(
        s.kind.toUpperCase() + (s.provisional ? ' PROVISIONAL' : ''),
        s.target.name,
        '· staged only',
      );
    if (s.kind === 'open') console.log(JSON.stringify(result.navigation.at(-1)));
    for (const d of result.diagnostics) console.log(d.code, d.objective + '.' + d.slot, d.reason);
  }
  prompt();
  for await (const line of rl) {
    try {
      if (line.trimStart().startsWith('.')) {
        const [, cmd, path] = line.trim().match(/^(\S+)(?:\s+(.+))?$/);
        if (cmd === '.quit!' && !path) {
          source = baseline;
          buffer = '';
          break;
        }
        if (cmd === '.quit' && !path) {
          if (!dirty()) break;
          console.error('Unsaved draft. Use .save PATH or .quit! to discard.');
        } else if (cmd === '.reset' && !path) buffer = '';
        else if (cmd === '.help' && !path)
          console.log(
            '.load PATH   .diff   .save NEW_PATH   .review NEW_PATH   .reset (clear pending input)   .quit   .quit! (discard)',
          );
        else if (cmd === '.load' && path) {
          if (dirty()) throw new Error('Unsaved draft. Save it before loading another file.');
          if (!lstatSync(path).isFile()) throw new Error('Expected a regular file.');
          const staged = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
          parseCll(staged);
          source = baseline = staged;
          buffer = '';
          console.log(
            'Staged',
            path,
            '· revision',
            identifySource(source, context).revision,
            '· no commands dispatched',
          );
        } else if (cmd === '.review' && path) {
          if (values.fixture || pending() || !source || !path.endsWith('.cll'))
            throw new Error('Finish one non-fixture change and supply a new .cll file.');
          const result = resolveSource(source, context);
          const node = result.objectives[0]?.design;
          if (
            !result.complete ||
            result.objectives.length !== 1 ||
            !(node && ['insert', 'update', 'retire'].includes(node.kind)) ||
            node.provisional ||
            result.project ||
            result.navigation.length
          )
            throw new Error('Review requires one complete permanent change.');
          writeFileSync(path, source, { flag: 'wx', mode: 0o600 });
          baseline = source;
          console.log('Open /cll/author, select Authenticated review and load', path, '· no draft submitted');
        } else if (cmd === '.save' && path) {
          if (pending() || !source) throw new Error('Finish a statement before saving.');
          writeFileSync(path, source, { flag: 'wx', mode: 0o600 });
          baseline = source;
          console.log('Saved', path);
        } else if (cmd === '.diff' && !path) {
          // Session edits are append-only, so the baseline is always a prefix.
          const added = source.slice(baseline.length) + (pending() ? buffer : '');
          console.log(
            added
              ? added
                  .trimEnd()
                  .split('\n')
                  .map((l) => '+ ' + l)
                  .join('\n')
              : 'No changes.',
          );
        } else throw new Error('Invalid console command. Try .help');
      } else {
        const { parts, rest } = splitLine(line);
        for (const part of parts) {
          const statement = buffer + part;
          buffer = '';
          await submit(statement);
        }
        if (rest.trim() || buffer) buffer += rest + '\n';
      }
    } catch (e) {
      const d = e.diagnostic ?? e;
      console.error(d.code ?? 'CLL_CONSOLE', d.line ? `${d.line}:${d.column}` : '', d.message);
      record(['CLL_UNAVAILABLE', 'CLL_STALE'].includes(e.code) ? 4 : e.errno ? 5 : 1);
    }
    prompt();
  }
  rl.close();
  if (pending()) record(1);
  if (dirty()) console.error('End of input with unsaved changes.');
  return status;
}
