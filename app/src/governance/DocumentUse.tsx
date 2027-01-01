import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { request } from '../shared/api/client'
import { API_BASE, getSessionToken } from '../shared/api/base'
import type { Workspace, UseAssociation } from '../../../server/src/governance/WorkspaceTypes'
type Association = UseAssociation<{source:string; destination_field:string; passage?:string}>

const path = '/governance/library'
const send = <T,>(value: object) => request<T>(path, { method: 'POST', body: JSON.stringify(value) })
type Item = {
  id: string
  title: string
  documentType: string
  identifier: string
  audience: string
  family: string
  native: boolean
  mine: boolean
  model: boolean
  project: string
  base: string
  withdrawn: boolean
  rights: string
  requested: string
  revision: string
}
type Detail = Item & { text: string; notes: string[]; pdf: boolean }
type Plan = {
  id: string
  target: string
  issues: string[]
  questions: { text: string }[]
  authority: string
  purpose: string
  reason: string
  classes: string[]
  previous: string[]
  scope: string
}
type State = {
  actor: string
  steward: boolean
  signed: boolean
  items: Item[]
  rights: Item[]
  catalog: { documentTypes: Record<string, string>; destinations: string[] }
  associations: (Association & {
    title: string
    target: string
    base: string
    mine: boolean
    canDecide: boolean
    stale: boolean
  })[]
  classes: {
    id: string
    name: string
    author: string
    status: string
    field: string
    documentType: string
    description: string
    examples: string
    impact?: { digest: string; count: number; tests: unknown[] }
  }[]
}
const words = (s: string) => s.replace(/_/g, ' ')
function Inventory({ state }: { state: State }) {
  const counts = new Map<string, number>()
  for (const item of state.items) counts.set(item.revision, (counts.get(item.revision) ?? 0) + 1)
  const affected = state.associations.filter((a) => a.stale)
  return (
    <section>
      <div className="gov-kicker">QA · Visible records only</div>
      <h2>Source inventory</h2>
      <p>
        {state.items.length} editions · {state.items.filter((i) => i.native).length} native records ·{' '}
        {[...counts.values()].filter((n) => n > 1).length} repeated hashes ·{' '}
        {state.items.filter((i) => i.withdrawn).length} withdrawn
      </p>
      <p>
        {state.rights.length} distribution requests ·{' '}
        {state.associations.filter((a) => a.status === 'pending').length} pending uses · {affected.length} need
        rechecking
      </p>
      <details>
        <summary>Review dependencies by edition</summary>
        {state.items.map((item) => {
          const uses = state.associations.filter((a) => a.input?.source === item.id)
          return (
            <div key={item.id}>
              <strong>{item.title}</strong> · {item.native ? 'Native access policy' : item.audience} ·{' '}
              {item.model ? 'Model permitted' : 'Model restricted'}
              {uses.length ? (
                <ul>
                  {uses.map((a) => (
                    <li key={a.id}>
                      {a.target} · {a.purpose} · {a.stale ? 'Recheck' : a.status}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No visible uses</p>
              )}
            </div>
          )
        })}
      </details>
    </section>
  )
}
function readPdf(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1]!)
    reader.onerror = () => reject(Error('Unable to read PDF.'))
    reader.readAsDataURL(file)
  })
}
function Action({
  label,
  body,
  run,
  secret = false,
  children,
}: {
  label: string
  body: object
  run: (body: object) => Promise<void>
  secret?: boolean
  children?: React.ReactNode
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const form = e.currentTarget
        const values = Object.fromEntries(new FormData(form))
        if (values.expires) values.expires = new Date(String(values.expires)).toISOString()
        else delete values.expires
        if ('model' in body) Object.assign(values, { model: values.model === 'on' })
        void run({ ...body, ...values })
        const password = form.querySelector<HTMLInputElement>('input[type=password]')
        if (password) password.value = ''
      }}
    >
      {children}
      <div className="gov-row">
        <label>
          Reason
          <input name="reason" required />
        </label>
        {secret && (
          <label>
            Confirm your password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
        )}
      </div>
      <button type="submit">{label}</button>
    </form>
  )
}

export function DocumentUse({ workspace }: { workspace: Workspace }) {
  const [params] = useSearchParams()
  const [tab, setTab] = useState('Library')
  const [state, setState] = useState<State>()
  const [selected, select] = useState(params.get('source') ?? '')
  const [detail, setDetail] = useState<Detail>()
  const [destination, setDestination] = useState(params.get('destination') ?? '')
  const [field, setField] = useState(params.get('field') ?? 'citation')
  const [passage, setPassage] = useState('')
  const [search, filter] = useState('')
  const [epoch, reload] = useState(0)
  const [plan, setPlan] = useState<Plan>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('SHOW TYPES; SHOW OPERATIONS;')
  const [answer, setAnswer] = useState('')
  const [purpose, setPurpose] = useState('')
  const [project, setProject] = useState('')
  const [instrument, setInstrument] = useState('')
  const input = {
    source: selected,
    destination,
    destination_field: field,
    passage: passage.trim() || undefined,
    purpose: purpose || undefined,
    project: project || undefined,
    instrument: instrument.trim() || undefined,
  }
  const serialized = JSON.stringify(input)
  useEffect(() => {
    let live = true
    setState(undefined)
    request<State>(path)
      .then((s) => {
        if (live) {
          setState(s)
          if (!s.items.some((i) => i.id === selected)) select(s.items[0]?.id ?? '')
        }
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [epoch, workspace.user.id])
  useEffect(() => {
    let live = true
    setDetail(undefined)
    setPassage('')
    setPlan(undefined)
    if (selected)
      request<Detail>(path + '?source=' + encodeURIComponent(selected))
        .then((d) => {
          if (live) setDetail(d)
        })
        .catch((e) => {
          if (live) setError(e.message)
        })
    return () => {
      live = false
    }
  }, [selected, epoch])
  useEffect(() => {
    let live = true
    setPlan(undefined)
    if (!selected || !destination) return
    const timer = setTimeout(
      () =>
        send<Plan>({ action: 'preview', input: JSON.parse(serialized) })
          .then((p) => {
            if (live) setPlan(p)
          })
          .catch((e) => {
            if (live) setError(e.message)
          }),
      300,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [serialized, epoch])
  async function run(body: object) {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const r = await send<{ id?: string; status?: string; unchanged?: boolean }>(body)
      setNotice(
        r.unchanged
          ? 'Already recorded.'
          : r.status === 'pending'
            ? 'Review requested. The draft remains available.'
            : 'Saved to the library journal.',
      )
      if ('action' in body && body.action === 'acquire' && r.id) {
        select(r.id)
        setTab('Library')
      }
      reload((n) => n + 1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const item = state?.items.find((i) => i.id === selected)
  const projects = workspace.items.filter((i) => i.kind === 'study')
  const options = projects.map((i) => (
    <option key={i.id} value={i.id}>
      {i.name}
    </option>
  ))
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!state && !error && <p>Checking library access…</p>}
      {state && (
        <fieldset disabled={busy}>
          <div className="gov-line">
            {['Library', 'Add publication', 'Decisions', 'Inspect CLL'].map((t) => (
              <button
                key={t}
                aria-pressed={t === tab}
                onClick={() => {
                  setTab(t)
                  setError('')
                  setNotice('')
                }}
              >
                {t}
                {t === 'Decisions'
                  ? ' · ' +
                    (state.rights.length +
                      state.associations.filter((a) => a.status === 'pending' || a.stale).length)
                  : ''}
              </button>
            ))}
          </div>
          {!state.signed && (
            <p>Notebook mode · Signed reviews and distribution approvals require a configured publisher.</p>
          )}
          {tab === 'Library' && (
            <div
              className="gov-split"
              style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,280px),1fr))' }}
            >
              <section>
                <div className="gov-kicker">Available to you · {state.items.length}</div>
                <input
                  type="search"
                  aria-label="Find a publication"
                  placeholder="Find by title, identifier or type"
                  value={search}
                  onChange={(e) => filter(e.target.value)}
                />
                {state.items
                  .filter((i) =>
                    [i.title, i.identifier, i.documentType].join(' ').toLowerCase().includes(search.toLowerCase()),
                  )
                  .map((i) => (
                    <div key={i.id} className="gov-line">
                      <button
                        style={{ width: '100%', textAlign: 'left' }}
                        aria-pressed={selected === i.id}
                        onClick={() => {
                          select(i.id)
                          setError('')
                        }}
                      >
                        {i.title}
                        <br />
                        <small>
                          {words(i.documentType)} · {i.withdrawn ? 'Withdrawn' : i.audience}
                        </small>
                      </button>
                    </div>
                  ))}
                {!state.items.length && <p>Add a publication to begin.</p>}
              </section>
              {detail && item && selected === detail.id && (
                <section>
                  <div className="gov-kicker">
                    {item.family} · {item.model ? 'Model processing permitted' : 'Restricted model access'}
                  </div>
                  <h2>{item.title}</h2>
                  <small>{item.id}</small>
                  <details>
                    <summary>Read and select a passage</summary>
                    {detail.pdf && (
                      <button
                        onClick={async () => {
                          try {
                            const res = await fetch(
                              API_BASE + path + '?source=' + encodeURIComponent(selected) + '&pdf=1',
                              { headers: { 'x-cl-session': getSessionToken() ?? '' } },
                            )
                            if (!res.ok) throw Error('Unable to open this edition.')
                            const a = document.createElement('a')
                            a.download = 'publication.pdf'
                            a.href = URL.createObjectURL(await res.blob())
                            a.click()
                            setTimeout(() => URL.revokeObjectURL(a.href), 5000)
                          } catch (e) {
                            setError((e as Error).message)
                          }
                        }}
                      >
                        Download original PDF
                      </button>
                    )}
                    <p
                      style={{ whiteSpace: 'pre-wrap', maxHeight: 300, overflow: 'auto' }}
                      onMouseUp={() => {
                        const t = window.getSelection()?.toString().trim()
                        if (t) setPassage(t)
                      }}
                    >
                      {detail.text}
                    </p>
                  </details>
                  <h3>Use this source</h3>
                  <label>
                    Where are you working?
                    <select
                      value={destination}
                      onChange={(e) => {
                        setDestination(e.target.value)
                        setError('')
                        setProject('')
                      }}
                    >
                      <option value="">Choose a saved destination</option>
                      {workspace.items
                        .filter(
                          (i) =>
                            i.write.allowed && state.catalog.destinations.includes(i.kind) && i.id !== selected,
                        )
                        .map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name} · {i.id}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Which part does it inform?
                    <select
                      value={field}
                      onChange={(e) => {
                        setField(e.target.value)
                        setPurpose('')
                      }}
                    >
                      {['citation', 'parameter', 'acceptance_criterion', 'instruction', 'report'].map((f) => (
                        <option key={f} value={f}>
                          {words(f)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Exact passage
                    <textarea
                      rows={3}
                      value={passage}
                      placeholder="Select text above or paste an exact quotation"
                      onChange={(e) => setPassage(e.target.value)}
                    />
                  </label>
                  <details>
                    <summary>Limit scope</summary>
                    <label>
                      Project
                      <select value={project} onChange={(e) => setProject(e.target.value)}>
                        <option value="">Use destination project</option>
                        {options}
                      </select>
                    </label>
                    <label>
                      Instrument ID
                      <input value={instrument} onChange={(e) => setInstrument(e.target.value)} />
                    </label>
                  </details>
                  {plan && (
                    <>
                      <h3>
                        {words(plan.purpose)} · {plan.scope}
                      </h3>
                      {plan.classes.length > 0 && <p>Required by {plan.classes.join(', ')}</p>}
                      {plan.previous.length > 0 && <p>Previously used for {plan.previous.join(', ')}</p>}
                      {plan.issues.map((t) => (
                        <p role="alert" key={t}>
                          {t}
                        </p>
                      ))}
                      {plan.questions.map((q) => (
                        <p key={q.text}>{q.text}</p>
                      ))}
                      {!purpose && field !== 'citation' && (
                        <div className="gov-row">
                          <button onClick={() => setPurpose(plan.purpose)}>It supplies the {words(field)}</button>
                          <button
                            onClick={() => {
                              setField('citation')
                              setPurpose('background')
                            }}
                          >
                            Background only
                          </button>
                        </div>
                      )}
                      {!plan.issues.length && !plan.questions.length && (
                        <>
                          <p>
                            {plan.authority === 'author'
                              ? 'This records a link to the saved revision.'
                              : 'An independent ' + plan.authority + ' must sign before reliance.'}
                          </p>
                          <Action
                            label={plan.authority === 'author' ? 'Save citation' : 'Request review'}
                            body={{ action: 'associate', input, id: plan.id }}
                            run={run}
                          />
                        </>
                      )}
                    </>
                  )}
                  <details>
                    <summary>My private notes · {detail.notes.length}</summary>
                    {detail.notes.map((n, i) => (
                      <p key={i}>{n}</p>
                    ))}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void run({ action: 'note', id: item.id, text: new FormData(e.currentTarget).get('text') })
                      }}
                    >
                      <textarea required name="text" />
                      <button>Add private note</button>
                    </form>
                  </details>
                  {item.mine && !item.withdrawn && (
                    <details>
                      <summary>Sharing and custody</summary>
                      <p>
                        Current audience · {item.audience}. Requested · {item.requested}. A new request immediately
                        restricts access until reviewed. Provide distribution evidence in the reason.
                      </p>
                      <Action
                        label="Update audience request"
                        body={{ action: 'request', id: item.id, base: item.base }}
                        run={run}
                      >
                        <select aria-label="Audience" name="target">
                          <option value="private">Only me</option>
                          <option value="project">Project</option>
                          <option value="lab">Lab</option>
                        </select>
                        <select aria-label="Sharing project" name="project">
                          <option value="">Select project if applicable</option>
                          {options}
                        </select>
                      </Action>
                      <Action
                        label="Transfer custody"
                        secret
                        body={{ action: 'custody', id: item.id, base: item.base }}
                        run={run}
                      >
                        <label>
                          Current reader
                          <select name="recipient">
                            {workspace.people
                              .filter((p) => p.id !== state.actor)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                          </select>
                        </label>
                      </Action>
                      <Action
                        label="Withdraw this edition"
                        secret
                        body={{ action: 'withdraw', id: item.id, base: item.base }}
                        run={run}
                      />
                    </details>
                  )}
                </section>
              )}
            </div>
          )}
          {tab === 'Add publication' && (
            <section>
              <h2>Retain an edition</h2>
              <p>
                Use a document you may store. Preapproved editions can be shared lab-wide. Other editions stay
                private until distribution rights are established. Requests include the title, identifier and
                rights evidence for QA. Personal notes stay private.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  const data = new FormData(e.currentTarget)
                  const file = data.get('file') as File
                  data.delete('file')
                  try {
                    if (file.size > 10000000) throw Error('Select a PDF up to 10 MB.')
                    if (file.size) data.set('text', 'PDF')
                    await run({
                      action: 'acquire',
                      data: Object.fromEntries(data),
                      pdf: file.size ? await readPdf(file) : undefined,
                    })
                  } catch (e) {
                    setError((e as Error).message)
                  }
                }}
              >
                <div className="gov-row">
                  <label>
                    Title
                    <input name="title" required />
                  </label>
                  <label>
                    Type
                    <select name="documentType">
                      {Object.keys(state.catalog.documentTypes).map((t) => (
                        <option key={t} value={t}>
                          {words(t)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  DOI or identifier
                  <input name="identifier" />
                </label>
                <label>
                  Source or edition
                  <input required name="originNote" />
                </label>
                <label>
                  PDF
                  <input type="file" name="file" accept="application/pdf" />
                </label>
                <label>
                  Or paste text
                  <textarea rows={4} name="text" />
                </label>
                <label>
                  Distribution evidence · unknown rights stay private
                  <input name="rights" />
                </label>
                <div className="gov-row">
                  <label>
                    Request access for
                    <select name="requested">
                      <option value="lab">Lab</option>
                      <option value="project">Project</option>
                      <option value="private">Only me</option>
                    </select>
                  </label>
                  <label>
                    Project if applicable
                    <select name="project">
                      <option value="">Choose project</option>
                      {options}
                    </select>
                  </label>
                </div>
                <button>Save publication</button>
              </form>
            </section>
          )}
          {tab === 'Decisions' && (
            <>
              {state.steward && <Inventory state={state} />}
              {state.rights.map((r) => (
                <section key={r.id}>
                  <div className="gov-kicker">
                    Distribution · {r.requested} {r.project}
                  </div>
                  <h2>{r.title}</h2>
                  <p>
                    {r.identifier} · {r.rights}
                  </p>
                  <small>Edition {r.revision}</small>
                  <Action
                    secret
                    label="Sign distribution decision"
                    run={(body) => run({ ...body, approve: (body as { approve: string }).approve === 'yes' })}
                    body={{ action: 'rights', id: r.id, base: r.base, model: false }}
                  >
                    <select name="approve" aria-label="Distribution decision">
                      <option value="no">Keep private</option>
                      <option value="yes">Grant requested audience</option>
                    </select>
                    <label>
                      <input type="checkbox" name="model" /> Permit model processing
                    </label>
                  </Action>
                </section>
              ))}
              {state.associations.map((a) => (
                <section key={a.id}>
                  <div className="gov-kicker">
                    {a.status} · {a.stale ? 'Recheck required' : a.purpose} · {a.scope}
                  </div>
                  <h2>
                    {a.title} → {a.target}
                  </h2>
                  {a.input && (
                    <>
                      <blockquote>{a.input.passage}</blockquote>
                      <p>
                        {words(a.input.destination_field)} · {a.requester} · {a.reason}
                      </p>
                      <details>
                        <summary>Revision evidence</summary>
                        <p>Source {a.sourceHash}</p>
                        <p>Destination {a.destinationHash}</p>
                        <p>Policy {a.policyHash}</p>
                        <p>
                          {a.reviewer} {a.expires}
                        </p>
                      </details>
                    </>
                  )}
                  {a.canDecide && (
                    <Action
                      secret
                      label="Sign decision"
                      body={{ action: 'review', base: a.base, id: a.id }}
                      run={run}
                    >
                      <select aria-label="Review decision" name="outcome">
                        <option value="declined">Return for changes</option>
                        {!a.stale && <option value="accepted">Approve this use</option>}
                      </select>
                      <label>
                        Expiry if applicable
                        <input type="date" name="expires" />
                      </label>
                    </Action>
                  )}
                  {a.mine && a.status === 'pending' && (
                    <Action
                      label="Withdraw request"
                      body={{ action: 'review', base: a.base, id: a.id, outcome: 'withdrawn' }}
                      run={run}
                    />
                  )}
                </section>
              ))}
              {state.classes.map((c) => (
                <section key={c.id}>
                  <div className="gov-kicker">
                    {c.name} · {c.status}
                  </div>
                  <p>{c.description}</p>
                  <p>{c.examples}</p>
                  <p>
                    Require independent review for {words(c.documentType)} · {words(c.field)}
                  </p>
                  {c.impact && c.author !== state.actor && ['active', 'proposed'].includes(c.status) && (
                    <>
                      <p>{c.impact.count} existing associations match in the publication journal.</p>
                      <details>
                        <summary>Check examples</summary>
                        <pre>{JSON.stringify(c.impact.tests, null, 2)}</pre>
                      </details>
                      <Action
                        secret
                        label="Sign class decision"
                        body={{ action: 'class-review', id: c.id, digest: c.impact.digest }}
                        run={run}
                      >
                        <select aria-label="Class decision" name="outcome">
                          {c.status === 'active' ? (
                            <option value="retired">Retire requirement</option>
                          ) : (
                            <>
                              <option value="dismissed">Return proposal</option>
                              <option value="active">Require independent review</option>
                            </>
                          )}
                        </select>
                      </Action>
                    </>
                  )}
                </section>
              ))}
              {!state.associations.length && !state.rights.length && !state.classes.length && (
                <section>No decisions to show.</section>
              )}
            </>
          )}
          {tab === 'Inspect CLL' && (
            <section>
              <h2>Inspect a proposed use</h2>
              <p>Read-only. Use an exact source and destination ID to inspect applicable obligations.</p>
              <textarea rows={7} value={code} onChange={(e) => setCode(e.target.value)} />
              {selected && destination && (
                <button
                  onClick={() =>
                    setCode(
                      'DESIGN reliance USING associate_source FROM @' +
                        JSON.stringify(selected) +
                        ' ON @' +
                        JSON.stringify(destination) +
                        ' WITH destination_field = ' +
                        JSON.stringify(field) +
                        ', purpose = ?purpose;\nSHOW REQUIREMENTS FOR reliance;',
                    )
                  }
                >
                  Use current selection
                </button>
              )}
              <button
                onClick={() => {
                  setError('')
                  setAnswer('')
                  void send({ action: 'inspect', code })
                    .then((r) => setAnswer(JSON.stringify(r, null, 2)))
                    .catch((e) => setError(e.message))
                }}
              >
                Inspect
              </button>
              <pre style={{ whiteSpace: 'pre-wrap' }}>{answer}</pre>
              <details>
                <summary>Suggest a governance class</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void run({ action: 'class', ...Object.fromEntries(new FormData(e.currentTarget)) })
                  }}
                >
                  <label>
                    CLL name
                    <input
                      required
                      name="name"
                      pattern="lab_[a-z][a-z0-9_]{1,60}"
                      placeholder="lab_manual_setting"
                    />
                  </label>
                  <label>
                    Require independent review for
                    <select name="documentType">
                      {Object.keys(state.catalog.documentTypes).map((t) => (
                        <option key={t} value={t}>
                          {words(t)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Used as
                    <select name="field">
                      <option value="parameter">Parameter</option>
                      <option value="citation">Citation</option>
                    </select>
                  </label>
                  <label>
                    Class and scope
                    <textarea name="description" required />
                  </label>
                  <label>
                    Include and exclude examples
                    <textarea name="examples" required />
                  </label>
                  <button>Send to QA</button>
                </form>
              </details>
            </section>
          )}
        </fieldset>
      )}
    </>
  )
}
