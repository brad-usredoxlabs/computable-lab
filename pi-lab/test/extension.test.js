import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { client } from '../client.js';
import { reviewProposal, key, proposalRows, proposals, closeProposal } from '../review.js';
const root = fileURLToPath(new URL('../../', import.meta.url));
const local = client({ root, api: '', session: '' });
const file = 'examples/plates/review.yaml';
test('real offline inventory and revision-pinned calculation', async () => {
  const inventory = await local.query({ query: 'SHOW COMPONENTS' });
  assert(inventory[0].entries.some((e) => e.id === 'gc-analysis'));
  const operation = 'bundle_percent_change';
  const { revision } = await local.preview({ operation });
  assert.match(revision, /^[a-f0-9]{64}$/);
  const preview = await local.preview({ operation, revision, inputs: { baseline: 80, reading: 60 } });
  assert.equal(preview.output.change, -25);
  assert.equal(preview.executionAuthorized, false);
  await assert.rejects(local.query({ query: 'SELECT r.id FROM records AS r;' }), /Live record/);
});
test('renders a map, compares steps and inspects wells without shell arguments', async () => {
  const plate = (args) => local.plate({ file, ...args }, undefined, root);
  const change = JSON.parse(await plate({ well: 'C3', from: 'step-1', to: 'step-2' }));
  assert.equal(change.before.volumeUl, 10);
  assert.equal(change.after.volumeUl, 35);
  assert.match(await plate({ by: 'volume' }), /Volume/);
  assert.match(await plate({ from: 'step-1', to: 'step-2' }), /Changes/);
  assert.equal(JSON.parse(await plate({ well: 'C3', by: 'material' })).volumeUl, 35);
  assert.equal(JSON.parse(await plate({ well: 'C3', at: 'step-1' })).volumeUl, 10);
  await assert.rejects(plate({ well: '--help' }));
  await assert.rejects(
    local.plate({ file: '../package.json' }, undefined, root + '/pi-lab'),
    /working directory/,
  );
});
test('uses the configured identity and never follows a server redirect', async (t) => {
  assert.throws(() => client({ api: 'http://lab.example/api' }));
  const server = createServer((req, res) => {
    if (req.headers['x-cl-session'] === 'test' && req.url === '/api/cll/query')
      res.end(JSON.stringify({ rows: [1] }));
    else {
      res.writeHead(302, { location: '/api/cll/query' });
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const lab = client({ api: 'http://127.0.0.1:' + server.address().port + '/api', session: 'test' });
  assert.deepEqual((await lab.query({ query: 'SHOW TYPES;' })).rows, [1]);
  await assert.rejects(lab.preview({ operation: 'bundle_example' }));
});
test('a proposal survives cancellation, requires approval and closes only on receipt', async () => {
  const workspace = 'https://lab.example/api/';
  const data = { workspace, source: 'draft', requestKey: 'abc', attested: true };
  const entries = [{ type: 'custom', customType: key, data }];
  const pi = { appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  let decisions = 0,
    prepared = 0;
  const lab = {
    workspace,
    prepare: async (p) => {
      prepared++;
      assert.deepEqual(p, data);
      return { review: { revision: 1 }, canApprove: true, duplicates: [], writes: [] };
    },
    decide: async (r, decision) => {
      assert.equal(r.revision, 1);
      assert.equal(decision, 'approve');
      decisions++;
      return { status: 'committed' };
    },
  };
  const run = (answers) =>
    reviewProposal(
      pi,
      {
        hasUI: true,
        sessionManager: { getBranch: () => entries },
        ui: {
          notify: (_, level) => assert.equal(level, 'info'),
          confirm: () => answers.shift(),
          select: () => answers.shift(),
        },
      },
      lab,
      () => {},
    );
  await run([false]);
  assert.equal(prepared, 0);
  await run([true, 'Approve and save', false]);
  assert.equal(decisions, 0);
  await run([true, 'Approve and save', true]);
  assert.equal(decisions, 1);
  await run([]);
  assert.equal(prepared, 2);
});
test('projects an authorized live graph and keeps review separate from proposal', async (t) => {
  const requests = [];
  const graph = {
    labwares: [{ labwareId: 'one', name: 'Live', addressing: { type: 'grid', rows: 2, columns: 2 } }],
    events: [],
  };
  const source = 'proposed source';
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push([req.url, body]);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/cll/plate-source')
      res.end(JSON.stringify({ graph, graphId: 'EVG-demo', graphRevision: 'r1' }));
    else if (req.url === '/api/cll/author')
      res.end(
        JSON.stringify({
          items: [
            { source, revision: 'r2', operation: 'INSERT', target: 'equipment', attested: true, slots: {} },
          ],
          diagnostics: [],
        }),
      );
    else res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const lab = client({ root, api: 'http://127.0.0.1:' + server.address().port + '/api', session: 'test' });
  assert.match(await lab.plate({ recordId: 'RUN-demo', revision: 'rev' }), /EVG-demo @ r1\nLive/);
  const { proposal } = await lab.propose({ source });
  assert.equal(proposal.attested, true);
  assert.deepEqual(requests, [
    ['/api/cll/plate-source', { recordId: 'RUN-demo', revision: 'rev' }],
    ['/api/cll/author', { kind: 'review-sources', profile: 'offline', source }],
  ]);
  assert.throws(() => lab.prepare({ ...proposal, workspace: 'other' }));
  await lab.prepare(proposal);
  assert.equal(requests[2][1].requestKey, proposal.requestKey);
  assert.equal(requests[2][1].revision, 'r2');
});
test('distinguishes offline, public inventory, and signed-in reads', async (t) => {
  const server = createServer((req, res) => {
    if (req.url === '/api/agent/components?view=inventory') return res.end('[{"id":"test"}]');
    if (req.url === '/api/auth/login') return res.end('{"success":true,"token":"test-session"}');
    if (req.url === '/api/cll/query' && req.headers['x-cl-session'] === 'test-session')
      return res.end('{"rows":[]}');
    res.writeHead(401);
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const api = 'http://127.0.0.1:' + server.address().port + '/api';
  const guest = client({ api, session: '' });
  assert.match(await local.status(), /Offline/);
  assert.match(await guest.status(), /--login/);
  assert.deepEqual(await guest.query({ query: 'SHOW COMPONENTS;' }), { rows: [{ id: 'test' }] });
  const session = await guest.login('test', 'fixture');
  assert.match(await client({ api, session }).status(), /^Connected/);
});

test('paper proposal needs review and a manual upload stays attached to its source', async (t) => {
  const reviewId = 'PSR-' + 'A'.repeat(48);
  const selection = { method: 'doi', value: '10.1234/test' };
  const base = '/api/paper-intake/reviews';
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    requests.push({ url: req.url, raw });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === base + '/propose')
      res.end(JSON.stringify({ selection, revision: 'r1', title: 'Test', actor: 'user' }));
    else if (req.url === base + '/approve') res.end(JSON.stringify({ reviewId, status: 'needs-upload' }));
    else if (req.url === base + '/' + reviewId)
      res.end(JSON.stringify({ id: reviewId, selection, status: 'needs-upload', versions: [] }));
    else if (req.url.startsWith(base + '/' + reviewId + '/acquire?'))
      res.end(JSON.stringify({ id: reviewId, status: 'ready', versions: [{ id: 'PAPER-test' }] }));
    else res.writeHead(404).end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const lab = client({ api: 'http://127.0.0.1:' + server.address().port + '/api', session: 'fixture' });
  const source = 'INGEST PUBLICATION "1234";';
  const { proposal } = await lab.propose({ source });
  const entries = [{ type: 'custom', customType: key, data: proposal }];
  const pi = { appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  const ui = {
    select: async () => 'Save source and retrieve PDF',
    confirm: async () => false,
    notify: assert.fail,
  };
  const review = () =>
    reviewProposal(pi, { hasUI: true, sessionManager: { getBranch: () => entries }, ui }, lab, () => {});
  await review();
  assert.equal(requests.length, 1);
  ui.confirm = async () => true;
  await review();
  assert.equal(requests[1].url, base + '/approve');
  assert.deepEqual(JSON.parse(requests[1].raw), { source, revision: 'r1' });
  assert.equal(entries[1].data.reviewId, reviewId);
  assert.equal(entries[2].data.closed, true);
  const pdf = root + 'server/test/fixtures/paper/example.pdf';
  assert.equal(await lab.uploadPaper(reviewId, pdf, async () => false), undefined);
  assert.equal(requests.length, 3);
  const receipt = await lab.uploadPaper(reviewId, pdf, async () => true);
  assert.equal(receipt.version.id, 'PAPER-test');
  assert.equal(requests.at(-1).raw.subarray(0, 5).toString(), '%PDF-');
});
test('binds only a confirmed parent receipt from this branch, then requires another review', async (t) => {
  const source = 'INSERT INTO run(title,experimentId) VALUES ("Run",?parent) AS child;';
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    calls.push(body);
    const ready = body.kind === 'bind';
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        items: [
          {
            source,
            revision: 'rev1',
            operation: 'INSERT',
            target: 'run',
            objective: 'child',
            attested: false,
            slots: { parent: ['experiment'] },
          },
        ],
        document: {
          revision: ready ? 'rev2' : 'rev1',
          source: ready ? source + '\nBIND child.parent = ' + body.value + ';' : source,
        },
        diagnostics: ready ? [] : [{ code: 'CLL_DECISION', slot: 'parent' }],
        results: [
          {
            entries: {
              plan: { operation: 'INSERT', objective: 'child', ready, gates: [], purpose: 'record-proposal' },
            },
          },
        ],
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const lab = client({ root, api: 'http://127.0.0.1:' + server.address().port + '/api', session: 'test' });
  const entries = [];
  const ctx = { sessionManager: { getBranch: () => entries } };
  const pi = { appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  const parent = { workspace: lab.workspace, source: 'parent', requestKey: 'first' };
  pi.appendEntry(key, parent);
  pi.appendEntry(key, { ...parent, workspace: 'elsewhere', closed: true, recordId: 'wrong' });
  const { proposal } = await lab.propose({ source, dependencies: { parent: 'first' } });
  pi.appendEntry(key, proposal);
  assert.deepEqual(
    proposalRows(ctx, lab).map((p) => p.status),
    ['pending', 'waiting for dependencies'],
  );
  await assert.rejects(lab.resolveDependencies(proposal, proposals(ctx, lab)), /Review dependency/);
  assert.equal(calls.length, 1);
  closeProposal(pi, parent, { status: 'committed', recordId: 'EXP-demo', revision: 'rev' });
  assert.deepEqual(
    proposalRows(ctx, lab).map((p) => p.status),
    ['committed', 'pending'],
  );
  const bound = await lab.resolveDependencies(proposal, proposals(ctx, lab));
  assert.equal(calls[1].value, '"EXP-demo"');
  assert.equal(bound.revision, 'rev2');
  assert.equal(bound.requestKey, proposal.requestKey);
  assert.match(bound.source, /BIND child.parent/);
  assert.equal(calls.length, 2);
});
test('an approval without a receipt stays open and is never reported as saved', async () => {
  const entries = [];
  const pi = { appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  const ctx = {
    hasUI: true,
    sessionManager: { getBranch: () => entries },
    ui: {
      confirm: async () => true,
      select: async () => 'Approve and save',
      notify: () => {},
    },
  };
  const lab = {
    workspace: 'lab',
    prepare: async () => ({ canApprove: true, duplicates: [], writes: [] }),
    decide: async () => {
      throw Error('Disconnected');
    },
  };
  pi.appendEntry(key, { workspace: 'lab', source: 'draft', requestKey: 'lost' });
  await reviewProposal(pi, ctx, lab, () => {});
  const [row] = proposalRows(ctx, lab);
  assert.match(row.status, /unconfirmed/);
  assert.equal(row.recordId, undefined);
  assert.ok(!proposals(ctx, lab).get('lost').closed);
});

test('lost approval uses its original CL status and never resubmits an unresolved decision', async () => {
  const data = { workspace: 'lab', source: 'draft', requestKey: 'lost' };
  const entries = [{ type: 'custom', customType: key, data }];
  const pi = { appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  const ctx = {
    hasUI: true,
    sessionManager: { getBranch: () => entries },
    ui: { confirm: async () => true, select: async () => 'Approve and save', notify: () => {} },
  };
  let attempts = 0;
  let online = false;
  const lab = {
    workspace: 'lab',
    prepare: async () => ({ canApprove: true, duplicates: [], writes: [] }),
    decide: async () => {
      attempts++;
      throw Error('Lost response');
    },
    reviewStatus: async (requestKey) => {
      assert.equal(requestKey, 'lost');
      if (!online) throw Error('Offline');
      return { status: 'committed', recordId: 'MAT-one', revision: 'saved' };
    },
  };
  const run = () => reviewProposal(pi, ctx, lab, () => {});
  await run();
  await run();
  assert.equal(attempts, 1);
  online = true;
  await run();
  assert.equal(attempts, 1);
  assert.equal(proposalRows(ctx, lab)[0].revision, 'saved');
});
