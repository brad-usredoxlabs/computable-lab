import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { Jobs, type Job } from './Jobs.js'

// Foreground-priority and cancellation contracts for Jobs, exercised with fake
// in-memory workers only: no model, network or filesystem paths. Scheduling is
// driven by manual tick() calls, never start(), so no timers are in play.
// Fixtures are synthetic office documents on a disposable in-memory database.

type Save = (progress: number, stage: string, data: unknown) => void

const seed = {
  actor: 'alice',
  key: 'memo',
  title: 'budget memo',
  kind: 'scan',
  revision: 'v1',
  source: 'doc',
  priority: 1,
  input: {},
}

const abortOn = (signal: AbortSignal) =>
  new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let db: Database.Database
let queue: Jobs | undefined

beforeEach(() => {
  db = new Database(':memory:')
})
afterEach(async () => {
  await queue?.close()
  queue = undefined
  db.close()
})

describe('foreground priority', () => {
  it('preempts running inference on overlap, keeps inference blocked until all reservations release, and never blocks cheap work', async () => {
    const signals: AbortSignal[] = []
    const run = vi.fn(async (job: Job, signal: AbortSignal, save: Save) => {
      signals.push(signal)
      save(25, 'first chunk', { offset: 1 })
      if (run.mock.calls.length === 1) await abortOn(signal)
      return { result: 1, summary: 'ready' }
    })
    const cheap = vi.fn(async () => ({ result: 2, summary: 'cheap ok' }))
    queue = new Jobs(db, { scan: { inference: true, run }, tidy: { inference: false, run: cheap } }, 0)
    const id = queue.enqueue(seed)

    const work = queue.tick()
    const release1 = queue.foreground()
    const release2 = queue.foreground()
    await work

    // Preemption happened exactly once even though foreground() overlapped.
    expect(run).toHaveBeenCalledTimes(1)
    expect(signals[0]!.aborted).toBe(true)
    const row = () => db.prepare('SELECT * FROM work WHERE id=?').get(id) as Job
    expect(row().state).toBe('queued')
    expect(row().stage).toBe('Waiting for chat')
    expect(row().pid).toBeNull()

    // One reservation still held: inference stays blocked (busy count), the
    // idle gate alone would not explain this.
    release1()
    await queue.tick()
    expect(run).toHaveBeenCalledTimes(1)

    // Cheap (non-inference) work runs and completes while inference is blocked.
    const cheapId = queue.enqueue({ ...seed, key: 'tidy', kind: 'tidy', title: 'expense summary' })
    await queue.tick()
    expect(cheap).toHaveBeenCalledTimes(1)
    expect((db.prepare('SELECT state FROM work WHERE id=?').get(cheapId) as Job).state).toBe('completed')
    expect(run).toHaveBeenCalledTimes(1)

    // Releasing the second reservation unblocks inference after the idle window.
    release2()
    await queue.tick()
    expect(run).toHaveBeenCalledTimes(2)
    expect(row().state).toBe('completed')
    expect(run.mock.calls[1]![0].checkpoint).toBe('{"offset":1}')
    expect(db.prepare('SELECT COUNT(*) AS n FROM notices').get() as { n: number }).toEqual({ n: 2 })
  })

  it('honours the idle delay after the last foreground reservation releases', async () => {
    const run = vi.fn(async (job: Job, signal: AbortSignal, save: Save) => {
      save(10, 'first chunk', { page: 1 })
      if (run.mock.calls.length === 1) await abortOn(signal)
      return { result: 1, summary: 'ready' }
    })
    queue = new Jobs(db, { scan: { inference: true, run } }, 40)
    const id = queue.enqueue(seed)

    // Let the initial idle window elapse so the first tick is eligible.
    await sleep(50)
    const work = queue.tick()
    const release = queue.foreground()
    await work
    release()

    // Still inside the idle window: the inference job must not be picked up.
    await queue.tick()
    expect(run).toHaveBeenCalledTimes(1)
    expect((db.prepare('SELECT state FROM work WHERE id=?').get(id) as Job).state).toBe('queued')

    // Past the idle window: the same job resumes.
    await sleep(50)
    await queue.tick()
    expect(run).toHaveBeenCalledTimes(2)
    expect((db.prepare('SELECT state FROM work WHERE id=?').get(id) as Job).state).toBe('completed')
  })
})

describe('requeue and resume', () => {
  it('requeues an interrupted job with checkpoint intact and resumes exactly once', async () => {
    const run = vi.fn(async (job: Job, signal: AbortSignal, save: Save) => {
      save(40, 'halfway', { offset: 7, note: 'office supplies' })
      if (run.mock.calls.length === 1) await abortOn(signal)
      return { result: 3, summary: 'ready' }
    })
    queue = new Jobs(db, { scan: { inference: true, run } }, 0)
    const id = queue.enqueue(seed)

    const work = queue.tick()
    const release = queue.foreground()
    await work

    // Requeued with progress preserved and no extra attempt consumed yet.
    const row = () => db.prepare('SELECT * FROM work WHERE id=?').get(id) as Job
    expect(row().state).toBe('queued')
    expect(row().stage).toBe('Waiting for chat')
    expect(row().progress).toBe(40)
    expect(row().checkpoint).toBe('{"offset":7,"note":"office supplies"}')
    expect(row().attempts).toBe(1)

    // Resume: handler sees the persisted checkpoint, attempts bumps, one publish.
    release()
    await queue.tick()
    expect(run).toHaveBeenCalledTimes(2)
    expect(run.mock.calls[1]![0].checkpoint).toBe('{"offset":7,"note":"office supplies"}')
    expect(row().state).toBe('completed')
    expect(row().attempts).toBe(2)
    expect(row().result).toBe('3')
    const notices = db.prepare('SELECT * FROM notices WHERE job=?').all(id)
    expect(notices).toHaveLength(1)
  })
})

describe('interruption semantics', () => {
  it('aborts the running signal but never marks the job failed or cancelled', async () => {
    let captured: AbortSignal | undefined
    let aborted = false
    const run = vi.fn(async (job: Job, signal: AbortSignal, save: Save) => {
      captured = signal
      await abortOn(signal)
      aborted = signal.aborted
      return { result: 1, summary: 'ready' }
    })
    queue = new Jobs(db, { scan: { inference: true, run } }, 0)
    const id = queue.enqueue(seed)

    const work = queue.tick()
    const release = queue.foreground()
    await work
    release()

    expect(captured).toBeDefined()
    expect(captured!.aborted).toBe(true)
    expect(aborted).toBe(true)
    const row = db.prepare('SELECT state,stage,pid,result FROM work WHERE id=?').get(id) as Pick<
      Job,
      'state' | 'stage' | 'pid' | 'result'
    >
    expect(row.state).toBe('queued')
    expect(row.stage).toBe('Waiting for chat')
    expect(row.pid).toBeNull()
    expect(row.result).toBeNull()
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM work WHERE state IN ('failed','cancelled')").get() as {
        n: number
      },
    ).toEqual({ n: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM notices').get() as { n: number }).toEqual({ n: 0 })
  })
})

describe('stale result suppression', () => {
  it('drops a result that resolves after preemption, including any child job', async () => {
    const run = vi.fn(async (job: Job, signal: AbortSignal) => {
      await abortOn(signal)
      // Late resolve with a full outcome and a child job: must publish nothing.
      return { result: 9, summary: 'late memo', next: { ...seed, key: 'child', title: 'follow-up memo' } }
    })
    queue = new Jobs(db, { scan: { inference: true, run } }, 0)
    const id = queue.enqueue(seed)

    const work = queue.tick()
    const release = queue.foreground()
    await work
    release()

    const row = db.prepare('SELECT state,result,stage FROM work WHERE id=?').get(id) as Pick<
      Job,
      'state' | 'result' | 'stage'
    >
    expect(row.state).toBe('queued')
    expect(row.result).toBeNull()
    expect(db.prepare('SELECT COUNT(*) AS n FROM notices').get() as { n: number }).toEqual({ n: 0 })
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM work WHERE state='completed'").get() as { n: number },
    ).toEqual({
      n: 0,
    })
    // No child job was enqueued from the stale outcome.
    expect(db.prepare('SELECT COUNT(*) AS n FROM work').get() as { n: number }).toEqual({ n: 1 })
  })

  it('never marks an aborted run as failed when the handler throws after abort', async () => {
    const run = vi.fn(async (job: Job, signal: AbortSignal) => {
      await abortOn(signal)
      throw new Error('late failure')
    })
    queue = new Jobs(db, { scan: { inference: true, run } }, 0)
    const id = queue.enqueue(seed)

    const work = queue.tick()
    const release = queue.foreground()
    await work
    release()

    const row = db.prepare('SELECT state,stage FROM work WHERE id=?').get(id) as Pick<Job, 'state' | 'stage'>
    expect(row.state).toBe('queued')
    expect(row.stage).toBe('Waiting for chat')
    expect(db.prepare('SELECT COUNT(*) AS n FROM notices').get() as { n: number }).toEqual({ n: 0 })
  })
})

describe('adjacent controls', () => {
  it('cancel interrupts a running inference job and a late-resolving handler publishes nothing', async () => {
    const run = vi.fn(async (job: Job, signal: AbortSignal) => {
      await abortOn(signal)
      return { result: 4, summary: 'late memo' }
    })
    queue = new Jobs(db, { scan: { inference: true, run } }, 0)
    const id = queue.enqueue(seed)

    const work = queue.tick()
    queue.control('alice', id, 'cancel')
    await work

    const row = db.prepare('SELECT state,result FROM work WHERE id=?').get(id) as Pick<
      Job,
      'state' | 'result'
    >
    expect(row.state).toBe('cancelled')
    expect(row.result).toBeNull()
    expect(db.prepare('SELECT COUNT(*) AS n FROM notices').get() as { n: number }).toEqual({ n: 0 })
  })

  it('close interrupts an active inference job back to queued for resume', async () => {
    const run = vi.fn(async (job: Job, signal: AbortSignal) => {
      await abortOn(signal)
      return { result: 5, summary: 'ready' }
    })
    queue = new Jobs(db, { scan: { inference: true, run } }, 0)
    const id = queue.enqueue(seed)

    const work = queue.tick()
    await queue.close()
    await work
    queue = undefined

    const row = db.prepare('SELECT state,stage FROM work WHERE id=?').get(id) as Pick<Job, 'state' | 'stage'>
    expect(row.state).toBe('queued')
    expect(row.stage).toBe('Waiting to resume')
    expect(db.prepare('SELECT COUNT(*) AS n FROM notices').get() as { n: number }).toEqual({ n: 0 })
  })
})
