import './GoogleMailSection.css'
import { useEffect, useState } from 'react'
import { API_BASE, getSessionToken } from '../../shared/api/base'

const types = ['pdf', 'txt', 'csv', 'tsv', 'fa', 'faa', 'fna', 'fasta']
type Route = { from: string; custodian: string; project: string | null }
type Options = { routes: Route[]; minutes: number; extensions: string[] }
type Status = {
  manager: boolean
  user: string
  version: string
  mine: Route[]
  accepted: boolean
  approved?: string[]
  busy: boolean
  connected: boolean
  waiting: boolean
  paused: boolean
  mailbox?: string
  actor?: string
  options?: Options
  last: string | null
  issue: string
  imported: number
  skipped: number
}
async function call(action: string, data?: unknown) {
  const session = getSessionToken()
  if (!session) throw Error('Sign in to manage Google Mail.')
  const res = await fetch(API_BASE + '/connectors/google-mail', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cl-session': session },
    body: JSON.stringify({ action, data }),
  })
  if (!res.ok)
    throw Error(
      res.status === 403
        ? 'Only lab administrators and designated custodians can access this connector.'
        : res.status === 400
          ? (await res.json()).message
          : 'Could not access the connector. Check your session and server.',
    )
  return res.json()
}
export function GoogleMailSection() {
  const [status, set] = useState<Status>()
  const [rules, setRules] = useState<Route[]>([])
  const [open, show] = useState(location.hash === '#google-mail')
  const [url, link] = useState('')
  const [error, report] = useState('')
  const [working, lock] = useState(false)
  async function refresh() {
    const data = await call('settings')
    set(data)
    setRules(data.options?.routes ?? [{ from: '', custodian: data.user, project: null }])
    if (!data.waiting) link('')
  }
  useEffect(() => {
    if (!open) return
    if (location.hash === '#google-mail') document.getElementById('google-mail')?.scrollIntoView?.()
    refresh().catch((e) => report(e.message))
  }, [open])
  useEffect(() => {
    if (!open || !(status?.busy || status?.waiting)) return
    const timer = setInterval(() => refresh().catch((e) => report(e.message)), 2000)
    return () => clearInterval(timer)
  }, [open, status?.busy, status?.waiting])
  async function act(action: string, form?: FormData) {
    report('')
    lock(true)
    try {
      let data: unknown = status?.version
      if (form) {
        const options = {
          routes: rules,
          minutes: Number(form.get('minutes')),
          extensions: form.getAll('extensions'),
        }
        data = options
        if (action === 'connect') {
          const file = form.get('client') as File
          let client
          try {
            if (file.size < 32768) client = JSON.parse(await file.text()).installed
          } catch {}
          if (!client) throw Error('Choose the Desktop app JSON downloaded from Google Cloud.')
          data = { mailbox: String(form.get('mailbox')).trim(), client, options }
        }
      }
      const result = await call(action, data)
      if (result.url) link(result.url)
      await refresh()
    } catch (e) {
      report((e as Error).message)
    } finally {
      lock(false)
    }
  }
  const opts = status?.options
  return (
    <div id="google-mail" className="gather-mail">
      <button
        type="button"
        onClick={() => {
          report('')
          show(!open)
        }}
        aria-expanded={open}
      >
        Google Mail {!open && status?.connected && <span>{status.mailbox}</span>}{' '}
        <span aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <>
          {error && <p role="alert">{error}</p>}
          {status && (
            <>
              <div className="gm-row">
                <div role="status">
                  <strong className={status.connected && !status.paused ? 'gm-active' : ''}>
                    {status.waiting
                      ? 'Waiting for Google sign-in…'
                      : status.busy
                        ? 'Working…'
                        : status.paused
                          ? 'Paused'
                          : status.connected
                            ? 'Connected'
                            : 'Connect a dedicated Gather inbox'}
                  </strong>
                  {status.connected && (
                    <>
                      {' '}
                      · {status.mailbox}
                      <small>Configured by {status.actor}</small>
                    </>
                  )}
                </div>
                {status.manager && status.connected && !status.waiting && (
                  <button
                    type="button"
                    className="gm-danger"
                    disabled={working || status.busy}
                    onClick={() => {
                      if (
                        confirm(
                          `Disconnect ${status.mailbox}? This stops syncing and revokes Google access for this account across the same Google Cloud project. Other connections using both may stop working. Imported records stay in CL.`,
                        )
                      )
                        act('disconnect')
                    }}
                  >
                    Disconnect
                  </button>
                )}
              </div>
              {status.issue && <p role="alert">{status.issue}</p>}
              {status.waiting && (
                <>
                  {url && (
                    <p>
                      <a href={url} target="_blank" rel="noreferrer">
                        Sign in with Google ↗
                      </a>{' '}
                      within five minutes.
                    </p>
                  )}
                  <button type="button" onClick={() => act('cancel')}>
                    Cancel sign-in
                  </button>
                </>
              )}
              {!status.waiting && (
                <fieldset disabled={working || status.busy}>
                  {status.mine.length > 0 && (
                    <div className="gm-row">
                      <div>
                        <strong>{status.accepted ? 'Custody accepted' : 'Review custody'}</strong> ·{' '}
                        {status.user}
                        {status.mine.map((r) => (
                          <small key={r.from}>
                            {r.from} → {r.project || 'Private intake'}
                          </small>
                        ))}
                        {!status.accepted && (
                          <small>Accept to receive future files from these senders.</small>
                        )}
                      </div>
                      <button
                        type="button"
                        className={status.accepted ? '' : 'gm-primary'}
                        onClick={() => act(status.accepted ? 'withdraw' : 'accept')}
                      >
                        {status.accepted ? 'Stop receiving these files' : 'Accept custody'}
                      </button>
                    </div>
                  )}
                  {status.manager && (
                    <>
                      {status.connected && (
                        <>
                          <div className="gm-row">
                            <div>
                              <strong>Last sync</strong>{' '}
                              {status.last ? new Date(status.last).toLocaleString() : 'pending'}
                              <small>
                                {status.imported} submitted · {status.skipped} skipped
                              </small>
                            </div>
                            <button
                              type="button"
                              disabled={status.paused || !status.approved?.length}
                              onClick={() => act('sync')}
                            >
                              Sync now
                            </button>
                          </div>
                          {status.paused && (
                            <p>
                              <a
                                href="https://myaccount.google.com/connections"
                                target="_blank"
                                rel="noreferrer"
                              >
                                Manage Google access
                              </a>{' '}
                              ·{' '}
                              <button
                                type="button"
                                onClick={() => {
                                  if (confirm('Have you revoked access in Google? Remove local credentials?'))
                                    act('forget')
                                }}
                              >
                                Remove locally
                              </button>
                            </p>
                          )}
                        </>
                      )}
                      <form
                        key={status.mailbox ?? 'setup'}
                        onSubmit={(e) => {
                          e.preventDefault()
                          act(status.connected ? 'configure' : 'connect', new FormData(e.currentTarget))
                        }}
                      >
                        {!status.connected && (
                          <>
                            <p>
                              Enable the{' '}
                              <a
                                href="https://console.cloud.google.com/apis/library/gmail.googleapis.com"
                                target="_blank"
                                rel="noreferrer"
                              >
                                Gmail API
                              </a>{' '}
                              and download an internal{' '}
                              <a
                                href="https://console.cloud.google.com/auth/clients"
                                target="_blank"
                                rel="noreferrer"
                              >
                                Desktop app OAuth client
                              </a>
                              . Google grants read access to the whole mailbox. Gather checks new inbox mail
                              after custody is accepted.
                            </p>
                            <p>
                              For remote setup, forward the sign-in port from this computer before connecting.
                              Keep the tunnel open through sign-in.
                            </p>
                            <code>
                              ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:42813:127.0.0.1:42813{' '}
                              {location.hostname}
                            </code>
                            <label>
                              Mailbox <input type="email" name="mailbox" required />
                            </label>
                            <label>
                              Desktop client JSON{' '}
                              <input
                                type="file"
                                accept=".json"
                                name="client"
                                required
                                style={{ maxWidth: '100%' }}
                              />
                            </label>
                          </>
                        )}
                        <div>
                          <h3>Sender rules</h3>
                          <small>
                            Exact addresses take priority. An @domain rule accepts every authenticated sender
                            at that domain.
                          </small>
                        </div>
                        {rules.map((r, i) => {
                          const change = (change: Partial<Route>) =>
                            setRules((old) => old.map((row, j) => (i === j ? { ...row, ...change } : row)))
                          return (
                            <fieldset key={i} className="gm-rule">
                              <legend>Rule {i + 1}</legend>
                              <div className="gm-fields">
                                <label>
                                  From{' '}
                                  <input
                                    required
                                    placeholder="billing@vendor.example"
                                    value={r.from}
                                    onChange={(e) => change({ from: e.target.value })}
                                  />
                                </label>
                                <label>
                                  CL custodian ID{' '}
                                  <input
                                    required
                                    placeholder="USR-…"
                                    value={r.custodian}
                                    onChange={(e) => change({ custodian: e.target.value })}
                                  />
                                </label>
                                <label>
                                  Project ID (optional){' '}
                                  <input
                                    value={r.project ?? ''}
                                    onChange={(e) => change({ project: e.target.value || null })}
                                  />
                                </label>
                                {rules.length > 1 && (
                                  <button
                                    type="button"
                                    className="gm-danger"
                                    onClick={() => setRules((old) => old.filter((_, j) => j !== i))}
                                  >
                                    Remove rule
                                  </button>
                                )}
                              </div>
                              {opts?.routes.some(
                                (saved) =>
                                  saved.from === r.from &&
                                  saved.project === r.project &&
                                  saved.custodian === r.custodian,
                              ) && (
                                <small>
                                  {status.approved?.includes(r.custodian)
                                    ? 'Custody accepted'
                                    : 'Awaiting custody'}
                                </small>
                              )}
                            </fieldset>
                          )
                        })}
                        <button
                          type="button"
                          onClick={() =>
                            setRules((old) => [...old, { from: '', custodian: status.user, project: null }])
                          }
                        >
                          + Add sender rule
                        </button>
                        <div className="gm-preferences">
                          <label className="gm-interval">
                            Check every{' '}
                            <input
                              type="number"
                              name="minutes"
                              defaultValue={opts?.minutes ?? 2}
                              min="2"
                              max="1440"
                              required
                            />{' '}
                            minutes
                          </label>
                          <fieldset className="gm-types">
                            <legend>Accepted file types</legend>
                            <div>
                              {types.map((t) => (
                                <label key={t}>
                                  <input
                                    name="extensions"
                                    type="checkbox"
                                    value={t}
                                    defaultChecked={(opts?.extensions ?? types).includes(t)}
                                  />{' '}
                                  {t.toUpperCase()}
                                </label>
                              ))}
                            </div>
                          </fieldset>
                        </div>
                        <div className="gm-row">
                          <div>
                            <small>
                              Files enter Gather as references. Senders cannot approve invoices or claims.
                            </small>
                            {status.connected && (
                              <strong>Saving changes requires all custodians to accept again.</strong>
                            )}
                          </div>
                          <button className="gm-primary" type="submit">
                            {status.connected ? 'Save settings' : 'Connect Google Mail'}
                          </button>
                        </div>
                      </form>
                    </>
                  )}
                </fieldset>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
