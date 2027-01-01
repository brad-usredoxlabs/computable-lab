import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { request } from '../../shared/api/client'
import { getCurrentUserId } from '../../shared/api/base'
import { useOptionalCurrentUser } from '../../shared/identity/CurrentUserProvider'
import type { PaperDraftView } from '../../../../server/src/knowledge/paper/claimTypes'

const endpoint = '/paper-intake/reviews/ontology-settings'
type Vocabulary = PaperDraftView['roles']
type Settings = { defaults: Vocabulary; effective: Vocabulary }

export function PaperOntologySection() {
  const actor = useOptionalCurrentUser()?.currentUserId ?? getCurrentUserId()
  return <Preferences key={actor} />
}

function Preferences() {
  const [params] = useSearchParams()
  const [settings, setSettings] = useState<Settings>()
  const [roleKey, setRoleKey] = useState('')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const section = useRef<HTMLDivElement>(null)
  const objectParam = params.get('paperObjectType')
  const roleParam = params.get('paperRole')

  useEffect(() => {
    let active = true
    request<Settings>(endpoint).then(data => {
      if (!active) return
      const entries = Object.entries(data.effective).flatMap(([type, defs]) =>
        Object.keys(defs).map(role => [type, role] as const))
      const first = entries.find(([t, r]) => t === objectParam && r === roleParam) ?? entries[0]
      setSettings(data)
      if (first) {
        setRoleKey(first.join('/'))
        setInput(data.effective[first[0]]![first[1]]!.prefixes.join(', '))
      }
      if (window.location.hash === '#ontology-search') section.current?.scrollIntoView?.()
    }).catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [objectParam, roleParam])

  const [type = '', role = ''] = roleKey.split('/')
  const defaults = settings?.defaults[type]?.[role]
  const effective = settings?.effective[type]?.[role]
  async function save(reset: boolean) {
    if (!settings || !effective || busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { prefixes } = await request<{ prefixes: string[] }>(endpoint, {
        method: 'PUT',
        body: JSON.stringify({ objectType: type, role, prefixes: reset ? null : input.split(/[\s,]+/).filter(Boolean) }),
      })
      setSettings({ ...settings, effective: { ...settings.effective,
        [type]: { ...settings.effective[type], [role]: { ...effective, prefixes } } } })
      setInput(prefixes.join(', '))
      setMessage(reset ? 'Role default restored.' : 'Your search default is saved.')
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  return <div id="ontology-search" ref={section} className="paper-ontology-settings">
    <p>Choose the ontology prefixes Paper Intake searches for your account. You can widen an individual search in the finding editor.</p>
    {settings && defaults && effective && <>
      <label>Paper concept and role
        <select className="edit-row__select" value={roleKey} disabled={busy} onChange={event => {
          const key = event.target.value
          const [t, r] = key.split('/')
          setRoleKey(key)
          setInput(settings.effective[t!]![r!]!.prefixes.join(', '))
          setMessage('')
          setError('')
        }}>
          {Object.entries(settings.effective).map(([t, defs]) =>
            <optgroup key={t} label={t.replace(/_/g, ' ')}>
              {Object.entries(defs).map(([r, def]) => <option key={r} value={t + '/' + r}>{def.label}</option>)}
            </optgroup>)}
        </select>
      </label>
      <label>Ontologies to search
        <input className="edit-row__input" value={input} disabled={busy} onChange={e => { setInput(e.target.value); setMessage('') }} />
      </label>
      <p>This role starts with {defaults.prefixes.join(', ')}. Separate prefixes with commas. Include <code>local</code> for your accessible CL terms, or enter <code>*</code> alone for all configured ontologies.</p>
      <div>
        <button className="btn btn-primary" disabled={busy || !input.trim()} onClick={() => void save(false)}>Save my default</button>{' '}
        <button className="btn" disabled={busy} onClick={() => void save(true)}>Use role default</button>
      </div>
    </>}
    {!settings && !error && <p role="status">Loading ontology settings…</p>}
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </div>
}
