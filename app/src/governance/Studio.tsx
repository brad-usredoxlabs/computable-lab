import { useState } from 'react'
import { Link } from 'react-router-dom'
import { request } from '../shared/api/client'
import {
  purposes,
  shareKinds,
  type Person,
  type Rule,
  type Change,
  type Workspace,
  type Impact,
} from '../../../server/src/governance/WorkspaceTypes'

function Picker({
  label,
  value,
  options,
  set,
}: {
  label: string
  value: string
  options: Person[]
  set: (v: string) => void
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {!options.some((o) => o.id === value) && <option value="">Select…</option>}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  )
}
const choices = (values: readonly string[]) => values.map((id) => ({ id, name: id }))
const modes = [
  { id: 'required', name: 'Required · existing and future records' },
  { id: 'default', name: 'Default · new owner policies only' },
  { id: 'discretionary', name: 'Remove this rule · individual grants remain' },
]
function describe(rule: Rule, d: Workspace) {
  const name = (id: string) => [...d.people, ...d.groups, ...d.items].find((p) => p.id === id)?.name ?? id
  const scope = rule.project === '*' ? 'Lab' : name(rule.project)
  return (
    scope +
    ' / ' +
    (rule.type === 'sharing'
      ? rule.kind + ' → ' + name(rule.principal) + ' · ' + rule.mode
      : (rule.purpose === '*' ? 'All uses' : rule.purpose) + ' → ' + rule.bundle)
  )
}

export function Studio({ data: d, refresh }: { data: Workspace; refresh: () => void }) {
  const [rule, setRule] = useState<Rule>({
    type: 'sharing',
    project: '*',
    kind: 'run',
    target: 'user',
    principal: '',
    mode: 'required',
  })
  const [reason, setReason] = useState('')
  const [preview, show] = useState<{ impact: Impact; prior?: Rule; sample?: string }>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [person, test] = useState('')
  const [record, select] = useState('')
  function change(r: Rule) {
    if (
      r.project !== rule.project ||
      r.type !== rule.type ||
      (r.type === 'sharing' && rule.type === 'sharing' && r.kind !== rule.kind)
    ) {
      select('')
      test('')
    }
    setRule(r)
    show(undefined)
    fail('')
  }
  async function send(submit: boolean) {
    wait(true)
    fail('')
    try {
      const response = await request<{ impact: Impact; prior?: Rule; sample?: string }>(
        '/governance/' + (submit ? 'propose' : 'preview'),
        {
          method: 'POST',
          body: JSON.stringify({
            rule,
            person,
            record,
            reason: reason.trim(),
            base: d.state.version,
            ...(submit ? { fingerprint: preview?.impact.fingerprint } : {}),
          }),
        },
      )
      if (submit) refresh()
      else show(response)
    } catch (e) {
      fail((e as Error).message)
      show(undefined)
    } finally {
      wait(false)
    }
  }
  const projects = [{ id: '*', name: 'Entire laboratory' }, ...d.items.filter((i) => i.kind === 'study')]
  if (!d.admin)
    return (
      <section>
        <h2>Policy studio</h2>
        <p>
          Sign in with a lab-wide administrator grant to simulate access or propose changes. You can inspect your
          own permissions at any time.
        </p>
        <Link to="/my-access">View my access →</Link>
      </section>
    )
  return (
    <>
      <p>
        Policy version {d.state.version} · Propose one change at a time. A second administrator must review it.
      </p>
      <div className="gov-split">
        <section>
          <fieldset disabled={busy}>
            <div className="gov-row">
              <button
                aria-pressed={rule.type === 'sharing'}
                onClick={() =>
                  change({
                    type: 'sharing',
                    project: rule.project,
                    kind: 'run',
                    target: 'user',
                    principal: '',
                    mode: 'required',
                  })
                }
              >
                Sharing
              </button>
              <button
                aria-pressed={rule.type === 'control'}
                onClick={() => change({ type: 'control', project: rule.project, purpose: '*', bundle: d.bundle })}
              >
                Run controls
              </button>
            </div>
            <Picker
              label="Scope"
              options={projects}
              value={rule.project}
              set={(project) => change({ ...rule, project })}
            />
            <small>
              Project rules match explicit project links. They do not traverse citations or other related records.
            </small>
            {rule.type === 'sharing' ? (
              <>
                <Picker
                  label="Record kind"
                  value={rule.kind}
                  options={choices(shareKinds)}
                  set={(kind) => change({ ...rule, kind: kind as typeof rule.kind })}
                />
                <Picker
                  label="Grant read access to"
                  value={rule.target}
                  options={choices(['user', 'group'])}
                  set={(target) => change({ ...rule, target: target as 'user' | 'group', principal: '' })}
                />
                <Picker
                  label="Recipient"
                  value={rule.principal}
                  options={rule.target === 'user' ? d.people : d.groups}
                  set={(principal) => change({ ...rule, principal })}
                />
                <Picker
                  label="Enforcement"
                  value={rule.mode}
                  options={modes}
                  set={(mode) => change({ ...rule, mode: mode as typeof rule.mode })}
                />
                <small>
                  Read only. Default grants remain editable through Share. Required access is evaluated separately
                  from individual grants.
                </small>
              </>
            ) : (
              <>
                <Picker
                  label="Intended use"
                  value={rule.purpose}
                  options={[{ id: '*', name: 'All uses' }, ...choices(purposes)]}
                  set={(purpose) => change({ ...rule, purpose: purpose as typeof rule.purpose })}
                />
                <Picker
                  label="Additional readiness checks"
                  value={rule.bundle}
                  options={[
                    ...d.bundles.map((b) => ({ id: b.id, name: b.label })),
                    { id: 'inherit', name: 'Remove this rule' },
                  ]}
                  set={(bundle) => change({ ...rule, bundle })}
                />
                <small>
                  Applicable checks accumulate. This requires a linked plan and cannot reduce lab requirements.
                </small>
              </>
            )}
            <h3>Test a decision · optional</h3>
            {rule.type === 'sharing' && (
              <Picker
                label="Reader"
                value={person}
                options={[{ id: '', name: 'No individual test' }, ...d.people]}
                set={(p) => {
                  test(p)
                  show(undefined)
                }}
              />
            )}
            <Picker
              label="Readable example"
              value={record}
              options={[
                { id: '', name: 'No example' },
                ...d.items.filter(
                  (i) =>
                    i.kind === (rule.type === 'sharing' ? rule.kind : 'run') &&
                    (rule.project === '*' || i.projects.includes(rule.project)),
                ),
              ]}
              set={(r) => {
                select(r)
                show(undefined)
              }}
            />
            <button className="gov-primary" onClick={() => send(false)}>
              Preview impact
            </button>
          </fieldset>
        </section>
        <div>
          <section aria-live="polite" className="gov-preview">
            <div className="gov-kicker">Decision preview</div>
            {error && <p role="alert">{error}</p>}
            {busy && <p>Checking the policy…</p>}
            {!preview ? (
              <p>Choose a scope and preview the change. Existing access stays in place.</p>
            ) : (
              <>
                <h3>Before</h3>
                {preview.prior ? describe(preview.prior, d) : 'No rule for this combination'}
                <h3>After</h3>
                {describe(rule, d)}
                <p>{preview.impact.records} records in scope</p>
                {rule.type === 'sharing' && (
                  <p>
                    Affected users · {preview.impact.people}
                    <br />
                    Read permissions added · {preview.impact.gains}
                    <br />
                    Removed · {preview.impact.losses}
                  </p>
                )}
                {preview.sample && <div className="gov-note">{preview.sample}</div>}
                <label>
                  Reason for change
                  <textarea maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
                </label>
                <button disabled={busy || !reason.trim()} className="gov-primary" onClick={() => send(true)}>
                  Submit for independent review
                </button>
              </>
            )}
          </section>
          <section>
            <h2>Effective rules</h2>
            {!d.rules.length && <p>Only lab defaults and record permissions apply.</p>}
            {d.rules.map((r, i) => (
              <button className="gov-item" key={i} onClick={() => change(r)} disabled={busy}>
                {describe(r, d)}
              </button>
            ))}
            <Link to="/governance/history">Review proposals →</Link>
          </section>
        </div>
      </div>
    </>
  )
}

function Review({ c, d, refresh }: { c: Change; d: Workspace; refresh: () => void }) {
  const [reason, set] = useState('')
  const [password, sign] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const stale = c.base !== d.state.version
  async function decide(outcome: string) {
    wait(true)
    try {
      await request('/governance/review', {
        method: 'POST',
        body: JSON.stringify({ id: c.id, reason, outcome, password }),
      })
      refresh()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
      sign('')
    }
  }
  return (
    <section>
      <div className="gov-kicker">
        {c.decision?.outcome ?? (stale ? 'Stale' : 'Awaiting review')} · Based on v{c.base}
      </div>
      <h2>{describe(c.rule, d)}</h2>
      <small>Proposal {c.id}</small>
      <p>
        {c.actor} · {new Date(c.at).toLocaleString()}
      </p>
      <div className="gov-note">{c.reason}</div>
      <p>
        {c.impact.records} in scope · Read grants added · {c.impact.gains} · {c.impact.losses} removed
      </p>
      {c.decision ? (
        <p>
          {c.decision.actor} · {new Date(c.decision.at).toLocaleString()} · {c.decision.reason}
        </p>
      ) : c.actor === d.user.id ? (
        <p>Another administrator must review your proposal.</p>
      ) : (
        <>
          <label>
            Review rationale
            <input maxLength={1000} value={reason} onChange={(e) => set(e.target.value)} />
          </label>
          <label>
            Confirm your identity
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => sign(e.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="gov-row">
            {['rejected', 'released'].map((o) => (
              <button
                key={o}
                disabled={!reason.trim() || !password || busy || (stale && o === 'released')}
                onClick={() => decide(o)}
              >
                {o === 'released' ? 'Approve and publish' : 'Reject'}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
export function History({ data, refresh }: { data: Workspace; refresh: () => void }) {
  return (
    <>
      {!data.admin ? (
        <p>Signed-in lab administrators can review the policy history.</p>
      ) : !data.state.changes.length ? (
        <p>No policy proposals yet.</p>
      ) : (
        [...data.state.changes].reverse().map((c) => <Review key={c.id} c={c} d={data} refresh={refresh} />)
      )}
    </>
  )
}
