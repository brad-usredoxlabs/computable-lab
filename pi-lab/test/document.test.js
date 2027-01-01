import { test } from 'node:test';
import assert from 'node:assert/strict';
import { client } from '../client.js';
test('only renders requested pinned pages and checks the image receipt', async (t) => {
  const id = 'PSR-' + 'A'.repeat(48),
    revision = 'REV-ABC',
    anchor = 'a'.repeat(64);
  const query = 'DESCRIBE DOCUMENT @"' + id + '" VERSION "' + revision + '" PAGE 2;';
  const lab = client({ api: 'http://127.0.0.1:3223/api', session: 'fixture' });
  const stub = t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(
      url.pathname,
      '/api/paper-intake/reviews/' + id + '/versions/' + revision + '/pages/2/image',
    );
    return Response.json({ id, revision, page: 2, anchor, mimeType: 'image/png', data: 'iVBOR123' });
  });
  await assert.rejects(lab.pageImage('DESCRIBE DOCUMENT @"' + id + '";'));
  assert.equal(stub.mock.callCount(), 0);
  await assert.rejects(lab.pageImage(query));
  assert.equal((await lab.pageImage(query, anchor)).page, 2);
});
