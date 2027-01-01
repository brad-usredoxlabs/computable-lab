// Independent of the HTTP server and publisher private key.
import { createHash, verify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { parse, stringify } from 'yaml'
const [, , mode, source, pin, repo, checkpoint] = process.argv
if (!repo || !['export', 'receive'].includes(mode))
  throw Error(
    'Usage: node server/qms-verify.mjs export packet.json trust.pem repoId [expectedHead] | receive ledger.db trust.pem repoId',
  )
const key = readFileSync(pin, 'utf8')
const hash = (value) => createHash('sha256').update(value).digest('hex')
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
function check(condition, msg) {
  if (!condition) throw Error(msg)
}
function load() {
  if (mode === 'export') {
    const packet = JSON.parse(readFileSync(source, 'utf8'))
    check(packet.repo === repo && packet.publicKey === key, 'Wrong publisher or repository')
    return packet.receipts
  }
  const db = new Database(source, { readonly: true, fileMustExist: true })
  return db
    .prepare('SELECT receipt FROM journal ORDER BY seq')
    .pluck()
    .all()
    .map((r) => JSON.parse(r))
}
let previous = null,
  sequence = 0
const latest = new Map(),
  paths = new Map()
for (const r of load()) {
  const e = r.event,
    a = e.evidence,
    old = latest.get(a.id)
  check(
    e.repo === repo &&
      e.sequence === ++sequence &&
      e.previous === previous &&
      verify(null, Buffer.from(canonical(e)), key, Buffer.from(r.signature, 'base64')),
    'Invalid journal chain or signature',
  )
  check(hash(a.output) === a.sha256 && (!paths.has(a.path) || paths.get(a.path).id === a.id), 'Output mismatch')
  if (e.phase === 'prepare')
    check(old?.phase !== 'prepare' && (old?.evidence.sha256 ?? null) === a.previousOutput, 'Wrong predecessor')
  else
    check(
      e.phase === 'commit' && old?.phase === 'prepare' && canonical(old.evidence) === canonical(a),
      'Unpaired commit',
    )
  if (mode === 'export') {
    let input
    if (a.build.format === 'computable-lab/yaml-v2') {
      const { schemaId, recordId, payload } = JSON.parse(a.input)
      const { $schema: ignoredSchema, recordId: ignoredId, ...body } = payload
      input = { $schema: schemaId, recordId, ...body }
    } else {
      check(a.build.format === 'computable-lab/yaml-v1', 'Unknown serialization format')
      input = parse(a.output)
    }
    check(
      input.recordId === a.id && stringify(input, { indent: 2, lineWidth: 80 }) === a.output,
      'Cannot reproduce YAML with installed serializer',
    )
  }
  previous = hash(canonical(r))
  latest.set(a.id, e)
  paths.set(a.path, a)
}
if (mode === 'export') {
  check(sequence > 0 && (!checkpoint || checkpoint === previous), 'Empty journal or checkpoint mismatch')
  console.log(
    JSON.stringify({
      repo,
      sequence,
      head: previous,
      pending: [...latest.values()].filter((e) => e.phase === 'prepare').map((e) => e.evidence.id),
    }),
  )
} else {
  const git = (...args) => execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 })
  const [old, next, ref, ...extra] = readFileSync(0, 'utf8').trim().split(/\s+/)
  check(
    !extra.length && ref === 'refs/heads/main' && /^[a-f0-9]{40,64}$/.test(next),
    'Expected a single update to main',
  )
  check(
    git('rev-list', '--parents', '-1', next).toString().trim() === next + ' ' + old,
    'Only a single linear commit may advance main',
  )
  const tree = git('ls-tree', '-rz', next).toString().split('\0').filter(Boolean)
  const found = new Set()
  for (const entry of tree) {
    const split = entry.indexOf('\t'),
      path = entry.slice(split + 1),
      a = paths.get(path)
    if (!a) {
      check(!/(^|\/)controlled-document\/|(^|\/)DOC-[^/]+\.ya?ml$/i.test(path), 'Unregistered controlled path')
      continue
    }
    const [mode, type, blob] = entry.slice(0, split).split(' ')
    check(
      mode === '100644' && type === 'blob' && hash(git('cat-file', 'blob', blob)) === a.sha256,
      'Unattested document change',
    )
    found.add(path)
  }
  check(found.size === paths.size, 'Retained file missing')
}
