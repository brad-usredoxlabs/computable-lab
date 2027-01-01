import { approvedEdition } from './ApprovedEditions.js'
import type { Rule } from './Classes.js'
import Database from 'better-sqlite3'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canonical, contentHash } from '../../revisions/RecordRevisionService.js'
import { problem } from '../PolicyBook.js'
import type { Use } from './Compiler.js'

export type Audience = 'private' | 'project' | 'lab'
export type Publication = {
  pdf?: string
  id: string
  revision: string
  title: string
  identifier: string
  documentType: string
  text: string
  originNote: string
  creator: string
  custodian: string
  audience: Audience
  project: string
  rights: string
  model: boolean
  withdrawn: boolean
  requested: Audience
}
export type Association = {
  id: string
  requester: string
  input: Use
  purpose: string
  authority: string
  destinationHash: string
  sourceHash: string
  scope: string
  policyHash: string
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn'
  reason: string
  reviewer?: string
  expires?: string
  at: string
}
type Change =
  | { kind: 'publication'; value: Publication }
  | { kind: 'association'; value: Association }
  | { kind: 'note'; value: { source: string; text: string } }
  | { kind: 'proposal'; value: Rule }
type Event = {
  channel: 'library-use/1'
  repo: string
  sequence: number
  prior: string
  actor: string
  time: string
  reason: string
  change: Change
}
export type Receipt = { event: Event; signature: string }
export function verifyHistory(rows: Receipt[], key: string, repo: string) {
  let last = ''
  for (const [i, row] of rows.entries()) {
    const e = row.event
    if (
      e.channel !== 'library-use/1' ||
      e.repo !== repo ||
      e.sequence !== i + 1 ||
      e.prior !== last ||
      (key ? !verify(null, Buffer.from(canonical(e)), key, Buffer.from(row.signature, 'base64')) : !!row.signature)
    )
      throw problem('Invalid library evidence. Investigation required.', 503)
    last = contentHash(row)
  }
  return last
}
export class UseJournal {
  private db: Database.Database
  readonly key: string
  readonly #signer
  private last = ''
  private size = 0
  readonly authorities: Record<string, string[]>
  constructor(
    readonly dir: string,
    readonly repo: string,
    private root?: string,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, encodeURIComponent(repo) + '.uses.sqlite')
    const marker = file + '.publisher'
    this.key = root ? readFileSync(join(root, 'trust.pem'), 'utf8') : ''
    this.#signer = root ? createPrivateKey(readFileSync(join(root, 'publisher.pem'))) : undefined
    this.authorities = root ? JSON.parse(readFileSync(join(root, 'roles.json'), 'utf8')) : {}
    if (this.#signer && createPublicKey(this.#signer).export({ format: 'pem', type: 'spki' }) !== this.key)
      throw Error('Library publisher mismatch')
    if (existsSync(marker) && (!existsSync(file) || readFileSync(marker, 'utf8') !== this.key))
      throw Error('Restore the library journal and its publisher before startup.')
    if (existsSync(file) && !lstatSync(file).isFile()) throw Error('Unsafe library storage')
    this.db = new Database(file)
    chmodSync(file, 0o600)
    this.db.pragma('synchronous = FULL')
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS history(seq INTEGER PRIMARY KEY, receipt TEXT NOT NULL);CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON history BEGIN SELECT RAISE(ABORT,'immutable'); END; CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON history BEGIN SELECT RAISE(ABORT,'immutable'); END;",
    )
    this.read()
    if (this.key && !existsSync(marker)) writeFileSync(marker, this.key, { mode: 0o600, flag: 'wx' })
  }
  rights(revision: string) {
    return approvedEdition(this.root, revision)
  }
  close() {
    this.db.close()
  }
  read() {
    const rows = (this.db.prepare('SELECT receipt FROM history ORDER BY seq').pluck().all() as string[]).map(
      (raw) => JSON.parse(raw) as Receipt,
    )
    const head = verifyHistory(rows, this.key, this.repo)
    if (rows.length < this.size || (this.size && contentHash(rows[this.size - 1]) !== this.last))
      throw problem('Library history changed.', 503)
    this.size = rows.length
    this.last = head
    const publications = new Map<string, Publication>(),
      associations = new Map<string, Association>()
    for (const {
      event: { change },
    } of rows) {
      if (change.kind === 'publication') publications.set(change.value.id, change.value)
      if (change.kind === 'association') associations.set(change.value.id, change.value)
    }
    return { rows, head, publications, associations }
  }
  append(base: string, actor: string, reason: string, change: Change) {
    if (
      this.root &&
      (readFileSync(join(this.root, 'trust.pem'), 'utf8') !== this.key ||
        contentHash(JSON.parse(readFileSync(join(this.root, 'roles.json'), 'utf8'))) !==
          contentHash(this.authorities))
    )
      throw problem('Publisher configuration changed. Restart after review.', 503)
    return this.db
      .transaction(() => {
        const { rows, head } = this.read()
        if (base !== head) throw problem('The library changed. Refresh before applying.')
        const event: Event = {
          channel: 'library-use/1',
          repo: this.repo,
          sequence: rows.length + 1,
          prior: head,
          actor,
          reason,
          change,
          time: new Date().toISOString(),
        }
        const receipt = {
          event,
          signature: this.#signer
            ? sign(null, Buffer.from(canonical(event)), this.#signer).toString('base64')
            : '',
        }
        this.db.prepare('INSERT INTO history VALUES (?,?)').run(event.sequence, JSON.stringify(receipt))
        return { receipt: contentHash(receipt), signed: !!this.#signer }
      })
      .immediate()
  }
}
import { writeFileSync } from 'node:fs'
export type Snapshot = ReturnType<UseJournal['read']>
