// Run on a protected snapshot. Print counts and the latest head, never library contents.
import Database from 'better-sqlite3'
import { createHash, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
const [, , file, pin, repo, checkpoint] = process.argv
if (!repo) throw Error('Usage: node server/verify-library.mjs file.uses.sqlite trust.pem repoId [expectedHead]')
const db = new Database(file, { readonly: true, fileMustExist: true })
const trust = readFileSync(pin, 'utf8')
const hash = (x) => createHash('sha256').update(x).digest('hex')
function canonical(x) {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']'
  if (x && typeof x === 'object')
    return (
      '{' +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(x[k]))
        .join(',') +
      '}'
    )
  return JSON.stringify(x)
}
let head = '',
  sequence = 0
const pdfs = new Set(),
  uses = new Map()
for (const raw of db.prepare('SELECT receipt FROM history ORDER BY seq').pluck().iterate()) {
  const receipt = JSON.parse(raw),
    e = receipt.event
  if (
    e.channel !== 'library-use/1' ||
    e.repo !== repo ||
    e.sequence !== ++sequence ||
    e.prior !== head ||
    !verify(null, Buffer.from(canonical(e)), trust, Buffer.from(receipt.signature, 'base64'))
  )
    throw Error('Invalid signed entry at ' + sequence)
  head = hash(canonical(receipt))
  if (e.change.kind === 'association') uses.set(e.change.value.id, e.change.value.status)
  if (e.change.kind === 'publication' && e.change.value.pdf) pdfs.add(e.change.value.pdf)
}
db.close()
if (!head || (checkpoint && checkpoint !== head)) throw Error('Empty journal or checkpoint mismatch')
for (const digest of pdfs)
  if (!/^[a-f0-9]{64}$/.test(digest) || hash(readFileSync(join(dirname(file), digest + '.pdf'))) !== digest)
    throw Error('Original PDF missing or changed')
console.log(
  JSON.stringify({
    repo,
    sequence,
    head,
    pdfs: pdfs.size,
    uses: uses.size,
    pending: [...uses.values()].filter((s) => s === 'pending').length,
  }),
)
