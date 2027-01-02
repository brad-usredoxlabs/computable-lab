import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { realpath, readFile, stat } from 'node:fs/promises';
import { basename, resolve, relative, isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const clean = (value) =>
  String(value).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');
const maxBytes = 8 * 1024 * 1024;
function run(root, args, input, signal) {
  if (!root)
    throw Error('Set PI_LAB_ROOT to a trusted Computable Lab checkout for local CLL and plate rendering.');
  return new Promise((done, fail) => {
    const child = spawn(process.env.PI_LAB_NODE || 'node', [join(root, 'server/scripts/cll.mjs'), ...args], {
      cwd: root,
      signal,
      timeout: 30000,
      env: { PATH: process.env.PATH, NO_COLOR: '1' },
      stdio: 'pipe',
    });
    let out = '',
      err = '',
      overflow = false;
    child.on('error', fail);
    child.stdin.on('error', (e) => {
      if (e.code !== 'EPIPE') fail(e);
    });
    child.stdout.setEncoding('utf8').on('data', (s) => {
      if (out.length + s.length > maxBytes) {
        overflow = true;
        child.kill();
      } else out += s;
    });
    child.stderr.setEncoding('utf8').on('data', (s) => {
      err = (err + s).slice(-1500);
    });
    child.on('close', (code) => {
      if (overflow) fail(Error('CLL output too large. Narrow the request.'));
      else if (code !== 0) fail(Error(clean(err || out.slice(0, 1000) || 'CLL failed or timed out.')));
      else done(out.trimEnd());
    });
    child.stdin.end(input);
  });
}

async function localPlate(cwd, file) {
  const base = await realpath(cwd);
  const path = await realpath(resolve(base, file));
  const rel = relative(base, path);
  if (isAbsolute(rel) || rel.startsWith('..') || !/[.](cll|json|ya?ml)$/i.test(path))
    throw Error('Choose a CLL, JSON or YAML plate in the working directory.');
  const info = await stat(path);
  if (!info.isFile() || info.size > maxBytes) throw Error('Choose a regular file up to 8 MiB.');
  return readFile(path, 'utf8');
}

export function configuredApi() {
  if (process.env.PI_LAB_API !== undefined) return process.env.PI_LAB_API;
  const dir = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  try {
    return readFileSync(join(dir, 'pi-lab', 'api'), 'utf8').trim();
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

export function navigationTargets(surfaces) {
  const entries = surfaces.flatMap(({ id, params, chatNavigation: nav, navigationReview }) => {
    if (!nav || nav.canonical) return [];
    const kind = nav.selectionKind ?? nav.binding ?? (nav.createKinds ? 'nodeType'
      : params?.runId === 'run' ? 'run' : params?.studyId === 'project' ? 'study' : undefined);
    const owner = params?.[navigationReview?.scopeField]?.replaceAll('-', ' ');
    const prerequisite = nav.requiresTask ?? (navigationReview
      ? `Select the relevant ${owner || 'record'} and open its review in the workspace.` : undefined);
    if (params && !kind && !prerequisite) return [];
    const aliases = surfaces.filter(s => s.chatNavigation?.canonical === id).map(s => s.id);
    return [{ id, kind, views: Object.keys(nav.views ?? {}), ...(aliases.length ? { aliases } : {}),
      ...(prerequisite ? { prerequisite } : {}), ...(nav.createKinds ? { createKinds: nav.createKinds } : {}) }];
  });
  // A concrete path for an admitted editor preset is a compatibility name.
  for (const editor of entries.filter(entry => entry.createKinds)) {
    const pattern = surfaces.find(s => s.id === editor.id).path;
    for (const kind of editor.createKinds) {
      const alias = surfaces.find(s => s.path === pattern.replace(':nodeType', kind));
      const index = entries.findIndex(entry => entry.id === alias?.id);
      if (index < 0 || entries[index] === editor || entries[index].prerequisite) continue;
      (editor.presets ??= {})[alias.id] = kind;
      (editor.aliases ??= []).push(alias.id);
      entries.splice(index, 1);
    }
  }
  // Preserve the four bookmarked routes while offering one Run destination.
  const modes = { planning: 'run-plan', design: 'run-design', execute: 'run-execute', acquisition: 'results' };
  const members = Object.values(modes);
  const design = entries.find(s => s.id === modes.design);
  if (!design || !members.every(id => entries.some(s => s.id === id && !s.prerequisite))) return entries;
  return [...entries.filter(s => !members.includes(s.id)), {
    id: 'run', kind: 'run', views: [...Object.keys(modes), ...design.views], modes, aliases: members,
  }];
}

export function resolveNavigationTarget(targets, { destination, recordId, view }) {
  const spec = targets.find((s) => s.id === destination || s.aliases?.includes(destination));
  if (spec?.prerequisite) throw Error(spec.prerequisite);
  if (spec?.presets && Object.hasOwn(spec.presets, destination)) {
    const kind = spec.presets[destination];
    if (recordId && recordId !== kind) throw Error('Conflicting record type.');
    recordId = kind;
  }
  if (spec?.createKinds && !spec.createKinds.includes(recordId))
    throw Error('Use a registered node type as recordId: ' + spec.createKinds.join(', '));
  if (spec?.modes) {
    if (destination === spec.id) {
      const mode = view && Object.hasOwn(spec.modes, view) ? spec.modes[view] : undefined;
      destination = mode ?? spec.modes.design;
      if (mode) view = undefined;
    } else if (view && (destination !== spec.modes.design || Object.hasOwn(spec.modes, view))) {
      throw Error('Choose one run mode or design view.');
    }
  } else if (spec) destination = spec.id;
  return { spec, destination, recordId, view };
}

export function client({
  root = process.env.PI_LAB_ROOT,
  api = configuredApi(),
  session = process.env.PI_LAB_SESSION,
} = {}) {
  const base = api ? new URL(api.replace(/\/+$/, '') + '/') : null;
  if (
    base &&
    (base.username ||
      base.password ||
      base.search ||
      base.hash ||
      !(
        base.protocol === 'https:' ||
        (base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
      ))
  )
    throw Error('Use an HTTPS lab API URL or loopback HTTP without credentials, query or fragment.');
  async function request(path, body, signal, upload) {
    if (!base) throw Error('Set PI_LAB_API to your Computable Lab API base URL.');
    const pdf = Buffer.isBuffer(body);
    const timeout = AbortSignal.timeout(pdf || path === 'paper-intake/reviews/approve' ? 300000 : 30000);
    const res = await fetch(new URL(path, base), {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: {
        ...(session ? { 'x-cl-session': session } : {}),
        ...(upload ? upload : body ? { 'Content-Type': pdf ? 'application/pdf' : 'application/json' } : {}),
      },
      body: pdf ? body : body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && path !== 'auth/login')
      throw Error(process.env.PI_LAB_WEB==='1'?'Lab session expired. Sign in again.':'Lab API connected. Sign in with ./scripts/pi-lab --login to access workspace records.');
    const data = await res.json().catch(() => null);
    if (!res.ok || !data)
      throw Error(
        clean(
          data?.message || data?.error || data?.diagnostics?.[0]?.message || 'Lab API returned ' + res.status,
        ),
      );
    return data;
  }
  return {
    paperDrafts: signal => request('agent/paper-drafts', undefined, signal),
    draft: (body, signal) => request('agent/pi-draft', body, signal),
    workspace: base?.href,
    async status() {
      if (!base) return 'Offline · local CLL only';
      try {
        await request('cll/query', { query: 'SHOW TYPES;', limit: 1 });
        return 'Connected · ' + base.href;
      } catch (error) {
        return base.href + ' · ' + clean(error.message);
      }
    },
    async login(username, password) {
      const data = await request('auth/login', { username, password });
      if (!data.success || !data.token) throw Error('The lab did not return a session.');
      return data.token;
    },
    async gatherAction({ googleMail, batch, search, retryId, items, project, purpose, reference }, signal) {
      if (googleMail !== undefined) {
        if (!['status','sync'].includes(googleMail) || [batch,search,retryId,items,project,purpose,reference].some(v=>v!==undefined))
          throw Error('Choose Google Mail status or sync alone.');
        return request('connectors/google-mail', { action: googleMail }, signal);
      }
      if ([batch, search, retryId, items].filter((x) => x !== undefined).length > 1)
        throw Error('Choose one of search, items, batch or retryId.');
      if (search) return this.gatherWeb(search, signal);
      const path = (id) => '/gather?batch=' + encodeURIComponent(id);
      if (items) {
        if (!Array.isArray(items) || !items.length || items.length > 100)
          throw Error('Gather accepts 1 to 100 public sources.');
        const unique = new Map();
        for (const { kind, value, providers, as } of items) {
          if (!['doi', 'pmid', 'url', 'result'].includes(kind)) throw Error('Choose local files in Gather.');
          const source = value.trim();
          const key = JSON.stringify([kind, kind === 'doi' ? source.toLowerCase() : source, as ?? 'auto']);
          const item = unique.get(key) ?? { id: randomUUID(), kind, value: source, as };
          if (providers) item.providers = [...new Set([...(item.providers ?? []), ...providers])];
          unique.set(key, item);
        }
        const entries = [...unique.values()];
        const { id } = await this.gather(
          { id: randomUUID(), items: entries, project, purpose, reference },
          signal,
        );
        return { status: 'queued', batch: id, path: path(id), itemIds: entries.map((i) => i.id) };
      }
      if (retryId) {
        const receipt = await this.gatherRetry(retryId, signal, true);
        return {
          status: 'queued',
          batch: receipt.batch,
          itemId: receipt.id,
          path: receipt.batch ? path(receipt.batch) : '/gather',
        };
      }
      const { batches } = await this.gatherStatus(batch, signal);
      return {
        batches: batches.map(({ id, purpose, summary, items }) => ({
          batch: id,
          path: path(id),
          purpose,
          summary: summary ?? 'In progress',
          items: items.map(({ id, name, state, issue, route, recordId, reused, history }) => ({
            history: history?.slice(-3),
            ...(state === 'abstract-only' && history?.some((a) => a.via === 'doi')
              ? {
                  retrieval:
                    'DOI retrieval already attempted. Submitting that DOI repeats the route. Access policy and cause are unknown.',
                }
              : {}),
            id,
            name,
            state,
            issue: issue || undefined,
            route: route || undefined,
            recordId: route ? recordId : undefined,
            reused: !!reused,
          })),
        })),
      };
    },
    async gatherStatus(id, signal) {
      return request('gather' + (id ? '?batch=' + encodeURIComponent(id) : ''), undefined, signal);
    },
    async gatherWeb(query, signal) {
      return request(
        'cll/query',
        { query: 'SEARCH sources FOR ' + JSON.stringify(query) + ' LIMIT 20;' },
        signal,
      );
    },
    async gather(payload, signal) {
      return request('gather', payload, signal);
    },
    async gatherRetry(id, signal, publicOnly = false) {
      if (!/^[a-z0-9-]{16,80}$/i.test(id)) throw Error('Invalid item ID');
      return request('documents/uploads/' + id + '/retry', publicOnly ? { publicOnly: true } : {}, signal);
    },
    async gatherFile(id, path) {
      if (process.env.PI_LAB_WEB === '1') throw Error('Use the browser file picker.');
      const info = await stat(path);
      if (!info.isFile() || info.size > 128 * 1024 * 1024 || !info.size)
        throw Error('Choose a nonempty file under 128 MiB.');
      return request('documents/uploads', await readFile(path), undefined, {
        'Content-Type': 'application/octet-stream',
        'x-upload-id': id,
        'x-file-name': encodeURIComponent(basename(path)),
      });
    },
    async pageImage(query, anchor, signal) {
      const page =
        /^\s*DESCRIBE\s+DOCUMENT\s+@"(PSR-[A-F0-9]{48})"\s+VERSION\s+"(REV-[A-F0-9]+)"\s+PAGE\s+([1-9]\d*)\s*;?\s*$/i.exec(
          query,
        );
      if (!page || (anchor && !/^[a-f0-9]{64}$/i.test(anchor)))
        throw Error(
          'Use DESCRIBE DOCUMENT @"PSR-id" VERSION "REV-id" PAGE 1; with an optional saved panel anchorId.',
        );
      const [, id, revision, n] = page;
      const data = await request(
        'paper-intake/reviews/' +
          id +
          '/versions/' +
          revision +
          '/pages/' +
          n +
          '/image' +
          (anchor ? '?anchor=' + anchor : ''),
        undefined,
        signal,
      );
      if (
        data.id !== id ||
        data.revision !== revision ||
        data.page !== Number(n) ||
        data.anchor !== anchor ||
        data.mimeType !== 'image/png' ||
        typeof data.data !== 'string' ||
        !data.data.startsWith('iVBOR')
      )
        throw Error('Invalid document render.');
      return data;
    },
    async governance(code, signal) {
      return request('governance/library/inspect', { code }, signal);
    },
    async query({ query }, signal) {
      // Old transcripts use PAPER. Resolve it through the same CLL reader.
      query=query.replace(/^\s*DESCRIBE\s+PAPER\s+@"(?:PSR|PAPER)-([A-F0-9]{48})"\s+PAGE\s+([1-9]\d*)\s*;?\s*$/i,
        'DESCRIBE DOCUMENT @"PSR-$1" PAGE $2;');
      if (base && /^\s*SHOW\s+COMPONENTS\s*;?\s*$/i.test(query))
        return { rows: await request('agent/components?view=inventory', undefined, signal) };
      if (base && /^\s*SHOW\s+HISTORY\s+OF\s/i.test(query))
        return request('cll/review/history', { source: query.trim().replace(/;?$/, ';') }, signal);
      if (base) return request('cll/query', { query, limit: 100, format: 'table' }, signal);
      if (!/^\s*(SHOW|DESCRIBE)\s/i.test(query))
        throw Error('Live record queries require PI_LAB_API. Offline mode supports SHOW and DESCRIBE.');
      return JSON.parse(
        await run(root, ['query', '--format', 'json', query.trim().replace(/;?$/, ';')], undefined, signal),
      ).results;
    },
    async preview({ operation, inputs, revision }, signal) {
      if (base) return request('agent/component-bundles/preview', { operation, inputs, revision }, signal);
      if (!/^bundle_[a-z0-9_]+$/.test(operation)) throw Error('Choose a bundle operation.');

      return JSON.parse(
        await run(
          root,
          [
            'preview',
            operation,
            ...(inputs ? [JSON.stringify(inputs)] : []),
            ...(revision ? ['--revision', revision] : []),
          ],
          undefined,
          signal,
        ),
      );
    },
    async plate({ file, recordId, revision, name, well, at, from, to, by }, signal, cwd) {
      if (file && process.env.PI_LAB_WEB === '1') throw Error('Use a live record ID in the browser.');
      if (Boolean(file) === Boolean(recordId) || (file && revision))
        throw Error('Choose a local file or a live record ID.');
      const action = from || to ? 'diff' : well ? 'inspect' : 'show';
      if (action === 'diff' && (!from || !to || at))
        throw Error('Choose one of show, well inspection, or a from/to comparison.');
      if (well && !/^[a-z]+[1-9]\d*$/i.test(well)) throw Error('Expected a well such as B3.');
      const args = [
        'plate',
        action,
        '-',
        ...(action === 'inspect' ? [well] : []),
        well ? '--format=json' : '--no-color',
      ];
      for (const [k, v] of Object.entries({ name, at, from, to, by: action === 'show' ? by : undefined }))
        if (v) args.push('--' + k + '=' + v);
      const live = recordId ? await request('cll/plate-source', { recordId, revision }, signal) : null;
      const input = live ? JSON.stringify(live.graph) : await localPlate(cwd, file);
      let map = await run(root, args, input, signal);
      if (well && action === 'diff') {
        const { wells, ...meta } = JSON.parse(map);
        const id = well.toUpperCase();
        if (!Object.hasOwn(wells, id)) throw Error('Well outside this plate: ' + id);
        map = JSON.stringify({ ...meta, well: id, ...wells[id] }, null, 2);
      }
      return clean((live ? live.graphId + ' @ ' + live.graphRevision + '\n' : '') + map);
    },
    async resolveDependencies(p, records) {
      let { source, revision } = p;
      let ready = false;
      for (const [slot, key] of Object.entries(p.dependencies)) {
        const parent = records.get(key);
        if (!parent?.closed || !parent.recordId || !['committed', 'reused', 'ready'].includes(parent.status))
          throw Error(
            'Review dependency ' + key + ' first. Current status is ' + (parent?.status ?? 'pending') + '.',
          );
        const report = await request('cll/author', {
          profile: 'offline',
          kind: 'bind',
          source,
          revision,
          objective: p.objective,
          slot,
          value: JSON.stringify(parent.recordId),
        });
        ({ source, revision } = report.document);
        ready = report.results[0]?.entries.plan?.ready && !report.diagnostics.length;
        if (report.diagnostics.some((d) => d.code !== 'CLL_DECISION'))
          throw Error('Cannot bind this proposal.');
      }
      if (!ready) throw Error('Dependencies did not resolve all required fields.');
      return { workspace: p.workspace, requestKey: p.requestKey, attested: p.attested, source, revision };
    },
    async propose({ source, dependencies }, signal) {
      const slots = Object.keys(dependencies ?? {});
      if (slots.length && /^\s*INGEST\s/i.test(source)) throw Error('Paper intake cannot have dependencies.');
      if (/^\s*INGEST\s/i.test(source)) {
        const paper = await request('paper-intake/reviews/propose', { source }, signal);
        return {
          proposal: { workspace: base.href, source, paper, requestKey: randomUUID() },
          report: { diagnostics: [], results: [paper] },
        };
      }
      const report = await request(
        'cll/author',
        { profile: 'offline', kind: 'review-sources', source },
        signal,
      );
      if (!report.items?.length) throw Error('No proposals returned. Check the lab API version.');
      const named = new Map(),
        used = new Set();
      const batch = report.items.map(({ slots: required, ...item }) => {
        const links = Object.entries(required).map(([slot, types]) => {
          const earlier = named.get(slot);
          if (earlier && Object.hasOwn(dependencies ?? {}, slot))
            throw Error('Ambiguous dependency ?' + slot);
          if (earlier && !types.includes(earlier.target))
            throw Error('?' + slot + ' requires ' + types.join(' or '));
          const ref =
            earlier?.requestKey ?? (Object.hasOwn(dependencies ?? {}, slot) ? dependencies[slot] : null);
          if (!ref)
            throw Error(
              'Unresolved ?' +
                slot +
                '. Name an earlier INSERT with AS ' +
                slot +
                ' or supply a dependency requestKey from SHOW PROPOSALS;',
            );
          if (!earlier) used.add(slot);
          return [slot, ref];
        });
        const proposal = {
          workspace: base.href,
          ...item,
          requestKey: randomUUID(),
          ...(links.length ? { dependencies: Object.fromEntries(links) } : {}),
        };
        if (item.objective) named.set(item.objective, proposal);
        return proposal;
      });
      if (slots.some((slot) => !used.has(slot)))
        throw Error('Each dependency needs a matching record link slot.');
      return { report, batch, proposal: batch.length === 1 ? batch[0] : undefined };
    },
    async explainProposal(proposal, signal) {
      if (proposal.paper) return proposal.paper;
      return request('cll/author', { profile: 'offline', kind: 'source', source: proposal.source }, signal);
    },
    // Only the interactive /lab-pdf command receives a local path.
    async uploadPaper(reviewId, file, confirm) {
      if (process.env.PI_LAB_WEB === '1') throw Error('Use the browser upload controls.');
      if (!/^PSR-[A-F0-9]{48}$/.test(reviewId)) throw Error('Invalid paper review ID.');
      const path = 'paper-intake/reviews/' + reviewId;
      const review = await request(path);
      if (
        review.id !== reviewId ||
        review.versions.length ||
        !['needs-upload', 'failed'].includes(review.status)
      )
        throw Error('This review is not waiting for a PDF.');
      const resolved = await realpath(file);
      const info = await stat(resolved);
      if (!info.isFile() || info.size > 50 * 1024 * 1024) throw Error('Choose a regular PDF up to 50 MiB.');
      const bytes = await readFile(resolved);
      if (bytes.subarray(0, 5).toString() !== '%PDF-') throw Error('Choose a PDF file.');
      if (!(await confirm(clean(resolved + '\n' + (review.title || '') + '\n' + review.selection.value))))
        return;
      const saved = await request(
        path + '/acquire?fileName=' + encodeURIComponent(basename(resolved)),
        bytes,
      );
      return {
        reviewId: saved.id,
        status: saved.status,
        version: saved.versions.at(-1),
        message: saved.message,
      };
    },
    async approvePaper({ workspace, source, paper }) {
      if (!base || workspace !== base.href) throw Error('Proposal belongs to another workspace.');
      return request('paper-intake/reviews/approve', { source, revision: paper.revision });
    },
    prepare({ workspace, source, revision, requestKey, attested }) {
      if (!base || workspace !== base.href) throw Error('Proposal belongs to another workspace.');
      return request('cll/review/prepare', { source, revision, requestKey, attested });
    },
    async documentTarget(recordId, { version, page, figure, table, part }, signal) {
      const valid = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(value);
      const positive = (n) => Number.isSafeInteger(n) && n > 0;
      if (!valid(recordId) || (version !== undefined && !valid(version)) ||
          (part !== undefined && (!valid(part) || !page)) ||
          [page, figure, table].some(n => n !== undefined && !positive(n)) ||
          [figure, table, part].filter(x => x !== undefined).length > 1)
        throw Error('Supply a document ID and one location. Use a page with a part ID.');
      const ref = '@' + JSON.stringify(recordId);
      const pin = version ? ' VERSION ' + JSON.stringify(version) : '';
      const kind = figure ? 'FIGURE' : table ? 'TABLE' : 'DOCUMENT';
      const query = kind === 'DOCUMENT'
        ? 'DESCRIBE DOCUMENT ' + ref + pin + ' PAGE ' + (page ?? 1) + ';'
        : 'DESCRIBE ' + kind + ' ' + ref + ' NUMBER ' + (figure ?? table) + pin + ';';
      const { rows } = await request('cll/query', { query, limit: 1 }, signal);
      const row = rows?.[0];
      if (!valid(row?.version) || !positive(row.page) || (version && row.version !== version) ||
          (page && row.page !== page) || (kind !== 'DOCUMENT' && !valid(row.id)))
        throw Error('Location unavailable. Check the document version and SHOW PARTS.');
      return { version: row.version, page: row.page, part: kind === 'DOCUMENT' ? part : row.id };
    },
    async destinations() {
      const { surfaces } = await request('surfaces');
      return navigationTargets(surfaces);
    },
    reviewStatus(requestKey) {
      return request('cll/review/status', { requestKey });
    },
    decide(review, decision, reuse) {
      return request('cll/review/decide', { ...review, decision, reuse });
    },
  };
}
