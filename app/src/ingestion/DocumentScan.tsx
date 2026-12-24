import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { request } from '../shared/api/client'

const categories = ['protocol', 'formulation', 'instrument', 'material']
type Job = {
  id: string
  source: string
  revision: string
  state: string
  parent?: string
  input: { selected?: string[]; manual?: boolean }
}
const pending = (job: Job) => ['running', 'queued'].includes(job.state)
const jobPath = (id: string) => '/workspace?view=Jobs&job=' + encodeURIComponent(id)

export function DocumentScan({ source, revision }: { source: string; revision?: string }) {
  const [selected, setSelected] = useState(categories.slice(0, 3))
  const [jobs, setJobs] = useState<Job[]>([])
  const [submitted, setSubmitted] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [checked, setChecked] = useState(false)
  const scan = submitted
    ? jobs.find((j) => j.id === submitted)
    : jobs.find((j) => {
        const fields = j.input.selected
        return j.input.manual && fields?.length === selected.length && selected.every((f) => fields.includes(f))
      })
  const child = scan && jobs.find((j) => j.parent === scan.id)
  const current = child ?? scan
  const checking = !!submitted && !scan
  const watching = checking || jobs.some(pending)
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const data = await request<{ jobs: Job[] }>('/workspace')
        if (live)
          setJobs(
            data.jobs.filter(
              (j) =>
                j.source === source &&
                (j.id === submitted || j.parent === submitted || (revision && j.revision === revision)),
            ),
          )
      } catch {
        // The queue endpoint remains usable if job history is unavailable.
      } finally {
        if (live) {
          setChecked(true)
          if (watching) timer = setTimeout(refresh, 5000)
        }
      }
    }
    void refresh()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [source, revision, submitted, watching])
  async function queue() {
    setBusy(true)
    setError('')
    try {
      const result = await request<{ id: string }>('/workspace/mine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, categories: selected }),
      })
      setSubmitted(result.id)
      window.dispatchEvent(new Event('workspace-change'))
    } catch {
      setError('Could not queue the scan. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  const other = jobs.find((j) => j.input.selected && j.id !== scan?.id)
  return (
    <section className="document-scan" aria-label="Document scan">
      <div>
        <h3>Scan this document for…</h3>
        <div className="document-scan__options">
          {categories.map((field) => (
            <label key={field}>
              <input
                type="checkbox"
                disabled={busy}
                checked={selected.includes(field)}
                onChange={(e) => {
                  setSelected(e.target.checked ? [...selected, field] : selected.filter((f) => f !== field))
                  setSubmitted('')
                  setError('')
                }}
              />
              {field[0]!.toUpperCase() + field.slice(1)}s
            </label>
          ))}
        </div>
      </div>
      {!current && !checking && (
        <button disabled={busy || !selected.length || !checked} onClick={queue}>
          {busy ? 'Queuing…' : 'Scan document'}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {current || checking ? (
        <p role="status">
          {checking || (current && pending(current))
            ? 'You’ll get a notification when the job is done.'
            : current?.state === 'completed'
              ? 'Scan complete.'
              : 'Scan ' + current?.state + '.'}{' '}
          <Link to={jobPath(scan?.id ?? submitted)}>
            {current?.state === 'completed' ? 'View results' : 'View job'}
          </Link>
        </p>
      ) : (
        other && (
          <p>
            <Link to={jobPath(other.id)}>
              {other.input.manual ? 'Previous scan' : 'Automatic scan'} · {other.state}
            </Link>
          </p>
        )
      )}
    </section>
  )
}
