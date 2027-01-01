import Database from 'better-sqlite3'
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canonical, contentHash } from '../revisions/RecordRevisionService.js'

export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export type Evidence = {
  id: string
  path: string
  actor: string
  role: string
  action: string
  reason: string
  input: string
  output: string
  sha256: string
  previousOutput: string | null
  build: unknown
  policy: unknown
  signatures: string[]
  subjectHead?: string
  family?: string
  state?: string
}
type Event = {
  repo: string
  sequence: number
  previous: string | null
  at: string
  phase: 'prepare' | 'commit'
  evidence: Evidence
  gitCommit: string | null
}
type Receipt = { event: Event; signature: string }
function requirePrivate(path: string, dir = false) {
  const s = lstatSync(path)
  if ((dir ? !s.isDirectory() : !s.isFile()) || s.mode & 0o077 || s.uid !== process.getuid?.())
    throw Error('QMS ownership or permissions invalid')
}

// Single-writer deployment. Unique sequence numbers also fence concurrent processes.
// A prepare reserves the ID even after a crash. Only a matching commit authorizes use.
export class Ledger {
  private db: Database.Database
  private key
  readonly publicKey: string
  readonly roster: Record<string, string[]>
  private version = -1
  private chain: Receipt[] = []
  private latest = new Map<string, Receipt>()
  private paths = new Map<string, string>()
  constructor(
    private root: string,
    readonly repo: string,
  ) {
    requirePrivate(root, true)
    for (const name of ['publisher.pem', 'trust.pem', 'roles.json', 'ledger.db']) requirePrivate(join(root, name))
    this.key = createPrivateKey(readFileSync(join(root, 'publisher.pem')))
    this.publicKey = readFileSync(join(root, 'trust.pem'), 'utf8')
    if (
      this.key.asymmetricKeyType !== 'ed25519' ||
      createPublicKey(this.key).export({ format: 'pem', type: 'spki' }) !== this.publicKey
    )
      throw Error('QMS publisher key mismatch')
    this.roster = JSON.parse(readFileSync(join(root, 'roles.json'), 'utf8'))
    this.db = new Database(join(root, 'ledger.db'), { fileMustExist: true })
    this.db.pragma('synchronous = FULL')
    this.refresh()
  }
  private refresh() {
    const v = this.db.pragma('data_version', { simple: true }) as number
    if (v === this.version) return
    const rows = this.db.prepare('SELECT receipt FROM journal ORDER BY seq').pluck().all() as string[]
    if (rows.length < this.chain.length) throw Error('QMS journal truncated')
    const latest = new Map<string, Receipt>(),
      paths = new Map<string, string>()
    let previous: string | null = null
    const chain: Receipt[] = []
    for (const raw of rows) {
      const r: Receipt = JSON.parse(raw),
        e = r.event,
        a = e.evidence
      if (
        e.repo !== this.repo ||
        e.sequence !== chain.length + 1 ||
        e.previous !== previous ||
        !verify(null, Buffer.from(canonical(e)), this.publicKey, Buffer.from(r.signature, 'base64')) ||
        digest(a.output) !== a.sha256 ||
        (this.chain[chain.length] && this.chain[chain.length]?.signature !== r.signature)
      )
        throw Error('Invalid QMS journal')
      const old = latest.get(a.id)
      if (
        e.phase === 'commit' &&
        (old?.event.phase !== 'prepare' || contentHash(old.event.evidence) !== contentHash(a))
      )
        throw Error('Unpaired QMS commit')
      latest.set(a.id, r)
      paths.set(a.path, a.id)
      chain.push(r)
      previous = contentHash(r)
    }
    this.latest = latest
    this.paths = paths
    this.chain = chain
    this.version = v
  }
  head(id: string) {
    this.refresh()
    return this.latest.get(id)
  }
  tracked(id: string, path: string) {
    this.refresh()
    return this.latest.has(id) || this.paths.has(path)
  }
  entries() {
    this.refresh()
    return [...this.latest.values()]
  }
  export() {
    this.version = -1
    this.refresh()
    return { repo: this.repo, publicKey: this.publicKey, receipts: this.chain }
  }
  append(phase: Event['phase'], evidence: Evidence, gitCommit: string | null = null) {
    requirePrivate(this.root, true)
    for (const name of ['publisher.pem', 'trust.pem', 'roles.json', 'ledger.db'])
      requirePrivate(join(this.root, name))
    if (
      readFileSync(join(this.root, 'trust.pem'), 'utf8') !== this.publicKey ||
      createPublicKey(readFileSync(join(this.root, 'publisher.pem'))).export({ format: 'pem', type: 'spki' }) !==
        this.publicKey ||
      contentHash(JSON.parse(readFileSync(join(this.root, 'roles.json'), 'utf8'))) !== contentHash(this.roster)
    )
      throw Error('Publisher configuration changed. Review and restart.')
    this.refresh()
    const last = this.chain.at(-1)
    const old = this.latest.get(evidence.id)
    if (phase === 'prepare') {
      if (
        old?.event.phase === 'prepare' ||
        (old?.event.evidence.sha256 ?? null) !== evidence.previousOutput ||
        (this.paths.has(evidence.path) && this.paths.get(evidence.path) !== evidence.id)
      )
        throw Error('Stale or pending publication')
      if (evidence.family && evidence.state === 'effective') {
        for (const { event } of this.latest.values()) {
          const a = event.evidence
          if (
            a.id !== evidence.id &&
            a.family === evidence.family &&
            (a.state === 'effective' || event.phase === 'prepare')
          )
            throw Error('Retire the current family release before publishing')
        }
      }
    } else if (old?.event.phase !== 'prepare' || contentHash(old.event.evidence) !== contentHash(evidence))
      throw Error('No matching preparation')
    const event: Event = {
      repo: this.repo,
      sequence: this.chain.length + 1,
      previous: last ? contentHash(last) : null,
      at: new Date().toISOString(),
      phase,
      evidence,
      gitCommit,
    }
    const receipt = { event, signature: sign(null, Buffer.from(canonical(event)), this.key).toString('base64') }
    this.db.prepare('INSERT INTO journal(seq,receipt) VALUES (?,?)').run(event.sequence, JSON.stringify(receipt))
    // Own commits do not change SQLite data_version. Keep the verified prefix
    // and only reload on an external commit or explicit full audit.
    const saved: Receipt = JSON.parse(JSON.stringify(receipt))
    this.chain.push(saved)
    this.latest.set(evidence.id, saved)
    this.paths.set(evidence.path, evidence.id)
  }
}
