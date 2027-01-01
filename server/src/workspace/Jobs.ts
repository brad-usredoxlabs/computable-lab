import { JobDiagnostics } from './JobDiagnostics.js'
import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { cancelTaskInference, withTaskInference } from '../ai/taskInference.js'

export type State = 'queued' | 'running' | 'paused' | 'cancelled' | 'failed' | 'completed'
export type Job = {
  id: string
  actor: string
  kind: string
  source: string
  revision: string
  title: string
  state: State
  priority: number
  progress: number
  stage: string
  updated: number
  created: number
  parent: string | null
  input: string
  checkpoint: string
  result: string | null
  attempts: number
}
export type NewJob = Pick<Job, 'kind' | 'actor' | 'source' | 'revision' | 'title'> & {
  key: string
  priority: number
  input: unknown
  parent?: string
}
type Outcome = { result: unknown; summary: string; next?: NewJob }
type Handler = {
  inference: boolean
  run: (
    job: Job,
    signal: AbortSignal,
    save: (progress: number, stage: string, data: unknown) => void,
  ) => Promise<Outcome>
}
export const conflict = (message: string) => Object.assign(Error(message), { statusCode: 409 })

// One worker per API. SQLite owns state, including the last completed chunk.
// Publication, child scheduling and notification are a single commit.
export class Jobs {
  readonly diagnostics = new JobDiagnostics()
  private active: { job: Job; task: string } | undefined
  private worker: Promise<void> | undefined
  private timer?: ReturnType<typeof setInterval>
  get usingModel() {
    return !!this.active && !!this.handlers[this.active.job.kind]?.inference
  }
  private busy = 0
  private idleAfter = 0
  private closed = false
  constructor(
    private db: Database.Database,
    private handlers: Record<string, Handler>,
    private idleMs = 15000,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS work(
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, kind TEXT NOT NULL, dedupe TEXT NOT NULL,
 source TEXT NOT NULL,revision TEXT NOT NULL,title TEXT NOT NULL,parent TEXT,
 state TEXT NOT NULL,priority INTEGER NOT NULL,progress INTEGER DEFAULT 0,stage TEXT NOT NULL,
 created INTEGER NOT NULL,updated INTEGER NOT NULL,attempts INTEGER DEFAULT 0,
 pid INTEGER,input TEXT NOT NULL,checkpoint TEXT NOT NULL DEFAULT '{}',result TEXT,
 UNIQUE(actor,dedupe));
 CREATE INDEX IF NOT EXISTS work_ready ON work(state,priority,created);
 CREATE TABLE IF NOT EXISTS observed_jobs(
 id TEXT PRIMARY KEY,actor TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL,stage TEXT NOT NULL,
 created INTEGER NOT NULL,updated INTEGER NOT NULL,pid INTEGER NOT NULL,output TEXT);
 CREATE TABLE IF NOT EXISTS notices(
 id INTEGER PRIMARY KEY,actor TEXT NOT NULL,job TEXT NOT NULL,source TEXT NOT NULL,
 message TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS notice_feed ON notices(actor,seen,id);`)
    for (const { pid } of db.prepare("SELECT DISTINCT pid FROM work WHERE state='running'").all() as {
      pid: number
    }[]) {
      try {
        process.kill(pid, 0)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ESRCH')
          db.prepare(
            "UPDATE work SET state='queued',stage='Resuming after restart',pid=NULL WHERE pid=? AND state='running'",
          ).run(pid)
      }
    }
    for (const row of db.prepare("SELECT id,actor,pid,kind FROM observed_jobs WHERE state='running'").all() as {
      id: string
      actor: string
      pid: number
      kind: string
    }[]) {
      try {
        process.kill(row.pid, 0)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ESRCH')
          this.observe(
            row.actor,
            row.id,
            row.kind,
            'failed',
            'Interrupted during restart. Reopen intake to retry.',
          )
      }
    }
    this.idleAfter = Date.now() + idleMs
  }
  start() {
    this.timer = setInterval(
      () => void this.tick().catch((e) => console.error('Workspace worker failed', e)),
      1000,
    )
    this.timer.unref()
  }
  foreground() {
    this.busy++
    if (this.usingModel) this.interrupt('queued', 'Waiting for chat')
    return () => {
      this.busy--
      this.idleAfter = Date.now() + this.idleMs
    }
  }
  private interrupt(state: State, stage: string) {
    if (!this.active) return
    const { job, task } = this.active
    this.db
      .prepare("UPDATE work SET state=?,stage=?,updated=?,pid=NULL WHERE id=? AND state='running'")
      .run(state, stage, Date.now(), job.id)
    cancelTaskInference(task)
  }
  async close() {
    this.closed = true
    clearInterval(this.timer)
    this.interrupt('queued', 'Waiting to resume')
    await this.worker
    this.diagnostics.clear()
  }
  // Native operators own replay and their review artifacts. Mirror only lifecycle metadata.
  observe(
    actor: string,
    id: string,
    kind: string,
    state: 'running' | 'completed' | 'failed',
    stage: string,
    output?: string,
  ) {
    if (this.closed) return
    const now = Date.now()
    this.db.transaction(() => {
      const saved = this.db
        .prepare(
          `INSERT INTO observed_jobs(id,actor,kind,state,stage,created,updated,pid,output) VALUES(?,?,?,?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET state=excluded.state,stage=excluded.stage,updated=excluded.updated,output=excluded.output
 WHERE observed_jobs.actor=excluded.actor AND observed_jobs.state='running'`,
        )
        .run(id, actor, kind, state, stage, now, now, process.pid, output ?? null)
      if (saved.changes && state !== 'running') this.notify(actor, id, '', kind + ' · ' + stage)
    })()
  }
  batchChanged?: (actor:string,id:string)=>boolean
  notify(actor: string, job: string, source: string, message: string) {
    if(this.batchChanged?.(actor,job))return
    this.db
      .prepare('INSERT INTO notices(actor,job,source,message,created) VALUES(?,?,?,?,?)')
      .run(actor, job, source, message, Date.now())
  }
  enqueue(job: NewJob) {
    if (!this.handlers[job.kind]) throw Error('Unknown job type')
    const now = Date.now()
    const entry = this.db
      .prepare(
        `INSERT INTO work(id,actor,kind,dedupe,source,revision,title,parent,state,priority,stage,created,updated,input)
 VALUES(?,?,?,?,?,?,?,?,'queued',?,?,?,?,?) ON CONFLICT(actor,dedupe) DO UPDATE SET priority=min(priority,excluded.priority) RETURNING id`,
      )
      .get(
        randomUUID(),
        job.actor,
        job.kind,
        job.key,
        job.source,
        job.revision,
        job.title,
        job.parent ?? null,
        job.priority,
        this.handlers[job.kind]!.inference ? 'Waiting for idle time' : 'Queued',
        now,
        now,
        JSON.stringify(job.input),
      ) as { id: string }
    return entry.id
  }
  control(actor: string, id: string, command: string) {
    const row = this.db.prepare('SELECT * FROM work WHERE actor=? AND id=?').get(actor, id) as Job | undefined
    if (!row) throw conflict('Job unavailable')
    const allowed: Record<string, State[]> = {
      pause: ['queued', 'running'],
      resume: ['paused'],
      cancel: ['paused', 'running', 'queued'],
      retry: ['failed', 'cancelled'],
    }
    if (!Object.hasOwn(allowed, command) || !allowed[command]!.includes(row.state))
      throw conflict('Job status changed. Refresh and try again.')
    const state = command === 'pause' ? 'paused' : command === 'cancel' ? 'cancelled' : 'queued'
    if (
      !this.db
        .prepare('UPDATE work SET state=?,stage=?,updated=?,pid=NULL WHERE actor=? AND id=? AND state=?')
        .run(state, state, Date.now(), actor, id, row.state).changes
    )
      throw conflict('Job status changed')
    this.batchChanged?.(actor,id)
    if (this.active?.job.id === id) cancelTaskInference(this.active.task)
  }
  async tick() {
    if (this.closed || this.worker) return
    const ready = Object.keys(this.handlers).filter(
      (k) => !this.handlers[k]!.inference || (!this.busy && Date.now() >= this.idleAfter),
    )
    const job = this.db
      .prepare(
        `UPDATE work SET pid=?,state='running',attempts=attempts+1,updated=?,stage='Processing' WHERE id=(
 SELECT id FROM work WHERE state='queued' AND kind IN (SELECT value FROM json_each(?)) ORDER BY priority,created LIMIT 1) RETURNING *`,
      )
      .get(process.pid, Date.now(), JSON.stringify(ready)) as Job | undefined
    if (!job) return
    const task = 'background-' + job.id
    this.active = { job, task }
    this.worker = withTaskInference(task, async (signal) => {
      try {
        const handler = this.handlers[job.kind]!
        const run = () =>
          handler.run(job, signal, (progress, stage, data) => {
            signal.throwIfAborted()
            this.db
              .prepare("UPDATE work SET progress=?,stage=?,checkpoint=?,updated=? WHERE id=? AND state='running'")
              .run(progress, stage, JSON.stringify(data), Date.now(), job.id)
          })
        const output = handler.inference
          ? await this.diagnostics.run(job.actor, job.id, job.attempts, [job.source], run)
          : await run()
        signal.throwIfAborted()
        this.db.transaction(() => {
          if (
            !this.db
              .prepare(
                "UPDATE work SET state='completed',progress=100,stage=?,result=?,checkpoint='{}',updated=?,pid=NULL WHERE id=? AND state='running'",
              )
              .run(output.summary, JSON.stringify(output.result), Date.now(), job.id).changes
          )
            return
          if (output.next) this.enqueue({ ...output.next, parent: job.id })
          this.notify(job.actor, job.id, job.source, output.summary)
        })()
      } catch (e) {
        if (signal.aborted) return
        const message = e instanceof JobIssue ? e.message : 'Processing failed. Check the source and retry.'
        this.db.transaction(() => {
          if (
            this.db
              .prepare("UPDATE work SET state='failed',stage=?,updated=?,pid=NULL WHERE id=? AND state='running'")
              .run(message, Date.now(), job.id).changes
          )
            this.notify(job.actor, job.id, job.source, message)
        })()
      }
    }).finally(() => {
      this.active = undefined
      this.worker = undefined
    })
    await this.worker
  }
}
export class JobIssue extends Error {
  readonly statusCode = 409
}
