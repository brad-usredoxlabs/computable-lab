import { useEffect, useState } from 'react'
import { request } from '../shared/api/client'

type Inspection = {
  fingerprint: string | null
  events: number
  checked: string
  rows: Array<{ id: string; path: string; state: string; sequence: number; status: string }>
}

export function Integrity() {
  const [report, setReport] = useState<Inspection>()
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    request<Inspection>('/governance/integrity')
      .then((r) => {
        if (live) setReport(r)
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [])
  async function download() {
    try {
      const data = await request('/governance/integrity?export=1')
      const link = document.createElement('a')
      link.download = 'controlled-documents.json'
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 5000)
    } catch (e) {
      setError(String(e))
    }
  }
  if (!report) return <section>{error || 'Comparing stored documents with signed evidence…'}</section>
  const issues = report.rows.filter((r) => r.status !== 'Verified')
  const verified = report.rows.filter((r) => r.status === 'Verified')
  return (
    <>
      <section>
        <div className="gov-kicker">Controlled documents · {new Date(report.checked).toLocaleString()}</div>
        <h2>
          {!report.fingerprint
            ? 'Publisher unavailable'
            : issues.length
              ? issues.length + ' quarantined'
              : 'No mismatches detected'}
        </h2>
        <p>
          {verified.length} verified files · {report.events} signed journal entries
        </p>
        <p>
          Quarantined files are excluded from the record store. Preserve the originals for investigation. A Git
          merge cannot approve them.
        </p>
      </section>
      {[
        [issues, 'Investigate'],
        [verified, 'Verified files'],
      ].map(
        ([rows, label]) =>
          typeof rows !== 'string' &&
          rows.length > 0 && (
            <section key={String(label)}>
              <h2>{String(label)}</h2>
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Record</th>
                      <th>State</th>
                      <th>Check</th>
                      <th>Entry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.path}>
                        <td>
                          {r.id}
                          <br />
                          <small>{r.path}</small>
                        </td>
                        <td>{r.state}</td>
                        <td>{r.status}</td>
                        <td>{r.sequence || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ),
      )}
      {report.fingerprint && (
        <section>
          <h2>Audit evidence</h2>
          <p>
            The export includes all signed document versions, signatures and revision contents. Store it with
            restricted access.
          </p>
          <p style={{ overflowWrap: 'anywhere' }}>Publisher key fingerprint (SHA-256) · {report.fingerprint}</p>
          <button onClick={download}>Download signed journal</button>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </>
  )
}
