import { it, expect, vi } from 'vitest'
import { publicationFromUrl } from './GatherSources.js'
import Database from 'better-sqlite3'
import { Jobs } from './Jobs.js'
import { Gather } from './Gather.js'
it('groups transfers and discovery into one replayable receipt, with isolated retry and scoped results', () => {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE jobs(actor,id,name,path,sha,recordId,state,web,policy,issue,PRIMARY KEY(actor,id))')
  const jobs = new Jobs(db, {})
  const gather = new Gather(db)
  jobs.batchChanged = (a, id) => gather.changed(a, id)
  const ids = new Set(['one'])
  const batch = {
    id: 'abcdefghijklmnop',
    items: ['abcdefghijklmnop1', 'abcdefghijklmnop2'].map((id) => ({ id, kind: 'file', value: id + '.pdf' })),
  }
  const submit = () => gather.create('me', batch, {} as never, ids)
  submit()
  submit()
  const messages = () => db.prepare('SELECT message FROM notices').all()
  const [a, b] = batch.items.map((i) => i.id) as [string, string]
  db.prepare("UPDATE jobs SET state='saved',recordId='one' WHERE id=?").run(a)
  db.prepare(
    "INSERT INTO work(id,actor,kind,dedupe,source,revision,title,state,priority,stage,created,updated,input) VALUES('w','me','discovery','k','one','v','T','running',1,'Scan',0,0,'{}')",
  ).run()
  gather.complete('me', a, '/library?doc=one', 'w')
  db.prepare("UPDATE jobs SET state='failed' WHERE id=?").run(b)
  jobs.notify('me', b, '', 'Failed')
  expect(messages()).toEqual([])
  db.exec("UPDATE work SET state='completed'")
  jobs.notify('me', 'w', 'one', 'done')
  expect(messages()).toHaveLength(1)
  expect(gather.list('other', ids)).toEqual([])
  expect(JSON.stringify(gather.list('me', new Set()))).not.toContain('doc=one')
  db.prepare("UPDATE jobs SET state='waiting' WHERE id=?").run(b)
  gather.changed('me', b)
  expect(messages()).toEqual([])
  db.prepare("UPDATE jobs SET state='saved',recordId='one' WHERE id=?").run(b)
  gather.complete('me', b, '/library?doc=one', undefined, true)
  new Gather(db).changed('me', a)
  expect(messages()).toEqual([{ message: 'Gather · 1 ready, 1 already saved' }])
  db.prepare("UPDATE jobs SET state='abstract-only', issue='No PDF' WHERE id=?").run(a)
  gather.changed('me', a)
  expect(messages()).toEqual([{ message: 'Gather · 0 ready, 1 already saved, 1 abstract only' }])
  const newer = 'newerbatch12345678'
  gather.create('me', { id: newer, items: [{ id: newer, kind: 'file', value: 'new.pdf' }] }, {} as never, ids)
  db.prepare("UPDATE jobs SET state='abstract-only',recordId='one' WHERE id=?").run(newer)
  expect(gather.list('me', ids, undefined, 'one').map((b) => b.id)).toEqual([newer])
  expect(gather.list('me', new Set(), undefined, 'one')).toEqual([])
  expect(gather.list('other', ids, undefined, 'one')).toEqual([])
  db.close()
})

import { classify, downloadSource } from './GatherSources.js'
it('distinguishes supplied files and rejects local network URLs', async () => {
  expect(await classify(Buffer.from('Safety Data Sheet'), 'manual.txt', 'auto')).toBe('safety_data_sheet')
  expect(await classify(Buffer.from('>example\nACGT'), 'upload.txt', 'auto')).toBe('sequence')
  expect(await classify(Buffer.from('Other'), 'notes.txt', 'auto')).toBe('document')
  await expect(downloadSource('http://127.0.0.1/private', 128)).rejects.toThrow()
})

it('identifies main PMC PDFs and PubMed pages before downloading and falls back when lookup fails', async () => {
  const hit = {
    pmid: '1234',
    pmcid: 'PMC5678',
    doi: '10.1234/example',
    title: 'Example',
    abstractText: 'Abstract',
    isOpenAccess: 'N',
  }
  const fetcher = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ resultList: { result: [hit] } }))
  try {
    const url = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5678/pdf/paper.pdf?token=private'
    expect(await publicationFromUrl(url)).toMatchObject({
      selection: { method: 'doi', value: hit.doi },
      abstract: 'Abstract',
    })
    expect(String(fetcher.mock.calls[0]![0])).not.toContain('private')
    expect(await publicationFromUrl('https://pubmed.ncbi.nlm.nih.gov/1234/')).toMatchObject({ pmid: '1234' })
    expect(
      await publicationFromUrl('https://pmc.ncbi.nlm.nih.gov/articles/PMC5678/bin/supplement.pdf'),
    ).toBeUndefined()
    expect(await publicationFromUrl('https://example.org/articles/PMC5678/')).toBeUndefined()
    expect(fetcher).toHaveBeenCalledTimes(2)
    fetcher.mockRejectedValueOnce(Error('offline'))
    expect(await publicationFromUrl(url)).toBeUndefined()
  } finally {
    fetcher.mockRestore()
  }
})
