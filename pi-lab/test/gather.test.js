import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewProposal, proposalRows } from '../review.js';
import { client } from '../client.js';

test('Legacy Gather uses the review queue and sends the same receipt key on approval', async () => {
  const requestKey = 'a'.repeat(32),
    workspace = 'local';
  const gather = { id: requestKey, items: [{ id: 'b'.repeat(32), kind: 'doi', value: '10.1234/example' }] };
  const entries = [
    {
      type: 'custom',
      customType: 'pi-lab-proposal',
      data: { workspace, requestKey, gather, source: 'Gather one paper' },
    },
  ];
  const pi = { appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  let submitted = 0,
    choice = 'Keep pending';
  const lab = {
    workspace,
    gather: async (payload) => {
      submitted++;
      assert.deepEqual(payload, gather);
      return { id: payload.id };
    },
  };
  const ctx = {
    hasUI: true,
    ui: { select: async () => choice },
    sessionManager: { getBranch: () => entries },
  };
  await reviewProposal(pi, ctx, lab, () => {});
  assert.equal(submitted, 0);
  choice = 'Submit to Gather';
  await reviewProposal(pi, ctx, lab, (r) => assert.equal(r.path, '/gather?batch=' + requestKey));
  assert.equal(submitted, 1);
  assert.equal(entries.at(-1).data.closed, true);
});

test('Gather sends one escaped CLL source search and retains provider metadata', async (t) => {
  const lab = client({ api: 'http://127.0.0.1:3223/api', session: 'fixture' });
  const query = 'ice "snow"';
  const result = { rows: [{ title: 'Example', providers: ['OpenAlex', 'Crossref'] }] };
  const stub = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/api/cll/query');
    assert.equal(
      JSON.parse(options.body).query,
      'SEARCH sources FOR ' + JSON.stringify(query) + ' LIMIT 20;',
    );
    return Response.json(result);
  });
  assert.deepEqual(await lab.gatherWeb(query), result);
  assert.equal(stub.mock.callCount(), 1);
});

test('public intake queues directly, checks the receipt and retries the same item', async (t) => {
  const lab = client({ api: 'http://127.0.0.1:3223/api', session: 'fixture' });
  let batch, id;
  const stub = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.pathname === '/api/gather' && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      batch = body.id;
      assert.equal(body.items.length, 1);
      id = body.items[0].id;
      assert.deepEqual(body.items[0].providers, ['A', 'B']);
      assert.equal(body.project, 'STU-1');
      assert.equal(body.purpose, 'Read later');
      return Response.json({ id: batch }, { status: 202 });
    }
    if (opts.method === 'GET') {
      assert.equal(url.searchParams.get('batch'), batch);
      return Response.json({
        batches: [
          {
            id: batch,
            summary: 'Needs attention',
            items: [{ id, state: 'failed', issue: 'Download failed', recordId: 'temporary' }],
          },
        ],
      });
    }
    assert.equal(url.pathname, '/api/documents/uploads/' + id + '/retry');
    assert.equal(JSON.parse(opts.body).publicOnly, true);
    return Response.json({ batch, id }, { status: 202 });
  });
  const queued = await lab.gatherAction({
    project: 'STU-1',
    purpose: 'Read later',
    items: [
      { kind: 'doi', value: '10.1234/X', providers: ['A'] },
      { kind: 'doi', value: '10.1234/x', providers: ['B'] },
    ],
  });
  assert.deepEqual(queued, { batch, itemIds: [id], status: 'queued', path: '/gather?batch=' + batch });
  const [receipt] = (await lab.gatherAction({ batch })).batches;
  assert.equal(receipt.items[0].issue, 'Download failed');
  assert.equal(receipt.items[0].recordId, undefined);
  assert.deepEqual(await lab.gatherAction({ retryId: id }), {
    itemId: id,
    batch,
    status: 'queued',
    path: queued.path,
  });
  await assert.rejects(lab.gatherAction({ items: [{ kind: 'file', value: '/tmp/private' }] }));
  await assert.rejects(lab.gatherAction({ batch, retryId: id }));
  assert.equal(stub.mock.callCount(), 3);
});

test('review numbers agree with chat and stay stable after closure', async () => {
  const workspace = 'local',
    lab = { workspace };
  const entries = ['first', 'second', 'third'].map((requestKey) => ({
    type: 'custom',
    customType: 'pi-lab-proposal',
    data: { workspace, requestKey, source: requestKey, gather: { id: requestKey } },
  }));
  const pi = { appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  const ctx = {
    hasUI: true,
    sessionManager: { getBranch: () => entries },
    ui: {
      select: async (title) => {
        assert.match(title, /second/);
        return 'Discard proposal';
      },
    },
  };
  await reviewProposal(pi, ctx, lab, () => {}, '#2');
  assert.equal(proposalRows(ctx, lab)[1].status, 'dismissed locally');
  ctx.ui.select = async (_, options) => {
    assert.deepEqual(options, ['1. first', '3. third']);
  };
  await reviewProposal(pi, ctx, lab, () => {});
  assert.equal(proposalRows(ctx, lab)[2].number, 3);
});

import { gatherTools } from '../gather.js';
test('completion reaches Pi once without another model turn, even on session resume', async (t) => {
  const handlers = {},
    entries = [],
    notices = [];
  const pi = {
    on: (name, fn) => (handlers[name] = fn),
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }),
    sendMessage: (m, opts) => notices.push([m, opts]),
  };
  const ctx = { sessionManager: { getBranch: () => entries }, ui: { notify() {} } };
  let reads = 0;
  const lab = {
    workspace: 'test',
    gatherAction: async () => ({ batch: 'b', status: 'queued' }),
    gatherStatus: async () => ({
      batches: [
        {
          id: 'b',
          summary: ++reads === 1 ? null : 'Gather · 1 abstract only',
          items: [{ name: 'untrusted' }],
        },
      ],
    }),
  };
  const tool = gatherTools(pi, lab, 4);
  const queued = await tool({ items: [{}] }, null, ctx);
  assert.match(queued.message, /notify/);
  assert.match((await tool({ batch: 'b' }, null, ctx)).message, /without polling/);
  assert.equal(reads, 0);
  handlers.session_shutdown();
  handlers.session_start({}, ctx);
  for (let i = 0; i < 100 && !notices.length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(reads, 2);
  assert.equal(notices.length, 1);
  assert.equal(notices[0][1].triggerTurn, false);
  assert.equal(notices[0][0].content, 'Gather · 1 abstract only · /gather?batch=b');
  assert.equal(entries.at(-1).data.pending, false);
  handlers.session_shutdown();
});
