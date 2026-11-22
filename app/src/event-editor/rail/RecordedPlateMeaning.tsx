import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {v4 as uuidv4} from 'uuid'
import { apiClient, type CreateWellRoleAssignmentRequest, type MeasurementContextRecord, type WellGroupRecord, type WellRoleAssignmentRecord } from '../../shared/api/client'
import type { JsonSchema } from '../../types/kernel'
import type { WellId } from '../../types/plate'
import { useEventEditor } from '../EventEditorContext'
import type { GroupDraft } from './state'
import { parseBiologyNotes } from '../../graph/lib/biologyMetadata'

const SCHEMA = 'https://computable-lab.com/schema/computable-lab/well-role-assignment.schema.yaml'
const label = (value: string) => value.replace(/_/g, ' ')
const recordRef = (id: string, type: string) => ({ kind: 'record' as const, id, type })
const justification = (assignment?: WellRoleAssignmentRecord) => assignment?.justification ?? parseBiologyNotes(assignment?.notes).biologicalIntent ?? ''

/** The schema owns both the role vocabulary and its family classification. */
function familyFor(schema: JsonSchema, roleType: string): CreateWellRoleAssignmentRequest['roleFamily'] | null {
  for (const rule of (schema.allOf ?? []) as Array<{ if?: { properties?: { role_type?: { enum?: string[] } } }; then?: { properties?: { role_family?: { const?: string } } } }>) {
    if (rule.if?.properties?.role_type?.enum?.includes(roleType)) {
      return rule.then?.properties?.role_family?.const as CreateWellRoleAssignmentRequest['roleFamily'] ?? null
    }
  }
  return null
}

export function RecordedPlateMeaning({ placementId, selectedWells, drafts }: { placementId: string; selectedWells: WellId[]; drafts: GroupDraft[] }) {
  const { state, actions } = useEventEditor()
  // Legacy component fixtures and non-plate surfaces have no placement owner.
  const sourceId = state.placements?.find(p => p.placementId === placementId)?.labwareId
  return sourceId ? <PlateMeaning key={sourceId} sourceId={sourceId} selectedWells={selectedWells} drafts={drafts}
    onHighlight={wells => actions.setSelection({ labwareId: sourceId, wells, anchor: wells[0] ?? null })} /> : null
}

function PlateMeaning({ sourceId, selectedWells, drafts, onHighlight }: { sourceId: string; selectedWells: WellId[]; drafts: GroupDraft[]; onHighlight: (wells: WellId[]) => void }) {
  const [contexts, setContexts] = useState<MeasurementContextRecord[]>([])
  const [groups, setGroups] = useState<WellGroupRecord[]>([])
  const [assignments, setAssignments] = useState<WellRoleAssignmentRecord[]>([])
  const [versions, setVersions] = useState<Record<string, string>>({})
  const [schema, setSchema] = useState<JsonSchema | null>(null)
  const [focus, setFocus] = useState('')
  const [groupKey, setGroupKey] = useState('')
  const [roleType, setRoleType] = useState('')
  const [expected, setExpected] = useState('none')
  const [why, setWhy] = useState('')
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const generation = useRef(0)
  const pending = useRef<{ content: string; requestId: string } | null>(null)
  const refresh = useCallback(async () => {
    const current = ++generation.current
    setLoading(true); setError(null)
    try {
      const [readouts, membership, declaration] = await Promise.all([
        apiClient.listMeasurementContexts(sourceId), apiClient.listWellGroups(sourceId), apiClient.getSchema(SCHEMA),
      ])
      const roles = await Promise.all(readouts.items.map(c => apiClient.listWellRoleAssignments(c.id)))
      if (generation.current !== current) return
      setContexts(readouts.items); setGroups(membership.items); setSchema(declaration.schema ?? null)
      setAssignments(roles.flatMap(r => r.items))
      setVersions(Object.assign({}, readouts.versions, membership.versions, ...roles.map(r => r.versions)))
    } catch (e) {
      if (generation.current === current) setError(e instanceof Error ? e.message : 'Could not load recorded meaning.')
    } finally { if (generation.current === current) setLoading(false) }
  }, [sourceId])
  useEffect(() => { void refresh(); return () => { generation.current++ } }, [refresh])
  const readouts = useMemo(() => contexts.flatMap(context => context.readout_def_refs.map(readout => ({ context, readout, key: `${context.id}::${readout.id}` }))), [contexts])
  const active = readouts.find(r => r.key === focus) ?? readouts[0]
  const choices = useMemo(() => [
    ...groups.map(group => ({ key: group.id, name: group.name, wells: group.well_ids, record: group, draft: null as GroupDraft | null })),
    ...drafts.filter(draft => !groups.some(g => g.name === draft.name && [...g.well_ids].sort().join(',') === [...draft.wells].sort().join(',')))
      .map(draft => ({ key: `draft:${draft.id}`, name: draft.name, wells: draft.wells, record: null as WellGroupRecord | null, draft })),
    ...(selectedWells.length ? [{ key: 'selection', name: 'Selected wells', wells: selectedWells, record: null as WellGroupRecord | null, draft: null as GroupDraft | null }] : []),
  ], [drafts, groups, selectedWells])
  const selected = choices.find(g => g.key === groupKey) ?? choices[0]
  const activeAssignments = useMemo(() => {
    if (!active) return []
    const scoped = assignments.filter(a => a.measurement_context_ref.id === active.context.id
      && (a.readout_def_ref?.id === active.readout.id || !a.readout_def_ref && active.context.readout_def_refs.length === 1))
    const superseded = new Set(scoped.map(a => a.supersedes_ref?.id).filter(Boolean))
    return scoped.filter(a => !superseded.has(a.id))
  }, [active, assignments])
  const matching = selected?.record ? activeAssignments.filter(a => a.well_group_ref
    ? a.well_group_ref.id === selected.record!.id
    : a.subject_refs.map(r => r.id).sort().join(',') === selected.wells.map(w => `${sourceId}#${w}`).sort().join(',')) : []
  const assignment = matching.length === 1 ? matching[0] : undefined
  const meaningStale = Boolean(assignment?.source_versions && active && selected?.record &&
    (assignment.source_versions[active.context.id] !== versions[active.context.id]
      || assignment.source_versions[selected.record.id] !== versions[selected.record.id]
      || assignment.source_versions[active.readout.id] !== versions[active.readout.id]))
  const roleOptions = (schema?.properties?.role_type?.enum ?? []) as string[]
  const expectationOptions = (schema?.properties?.expected_behavior?.enum ?? []) as string[]
  useEffect(() => {
    setRoleType(assignment?.role_type ?? '')
    setExpected(assignment?.expected_behavior ?? 'none')
    setWhy(justification(assignment))
    setEditing(false); setNotice(null); pending.current = null
  }, [active?.key, selected?.key, assignment?.id])

  const save = async () => {
    if (!active || !selected || !schema || !roleType) return
    const roleFamily = familyFor(schema, roleType)
    if (!roleFamily || !versions[active.context.id] || selected.record && !versions[selected.record.id]) {
      setError('Reload the group and readout before recording meaning.'); return
    }
    const body: CreateWellRoleAssignmentRequest = {
      measurementContextRef: recordRef(active.context.id, 'measurement-context'),
      readoutDefRef: active.readout,
      subjectRefs: selected.record ? [recordRef(selected.record.id, 'well-group')]
        : selected.wells.map(well => recordRef(`${sourceId}#${well}`, 'well-selection')),
      ...(!selected.record ? { groupName: selected.name } : {}),
      roleFamily, roleType, expectedBehavior: expected as CreateWellRoleAssignmentRequest['expectedBehavior'],
      justification: why,
      sourceVersions: { [active.context.id]: versions[active.context.id],
        ...(versions[active.readout.id] ? { [active.readout.id]: versions[active.readout.id] } : {}),
        ...(selected.record ? { [selected.record.id]: versions[selected.record.id] } : {}),
        ...(assignment ? { [assignment.id]: versions[assignment.id] } : {}),
      },
      ...(assignment ? { supersedesRef: recordRef(assignment.id, 'well-role-assignment') } : {}),
    }
    const content = JSON.stringify(body)
    if (pending.current?.content !== content) pending.current = { content, requestId: uuidv4() }
    setSaving(true); setError(null); setNotice(null)
    try {
      const saved = await apiClient.createWellRoleAssignment({ ...body, requestId: pending.current.requestId })
      if (saved.wellGroupRef) setGroupKey(saved.wellGroupRef.id)
      await refresh()
      setEditing(false); setNotice('Intended meaning recorded. Observed performance remains a separate assessment.')
      pending.current = null
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not record meaning. Retry the same save.') }
    finally { setSaving(false) }
  }

  return <div className="plate-meaning" aria-label="Recorded plate meaning">
    <strong>Meaning by readout</strong>
    {loading ? <p role="status">Loading recorded meaning…</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {!loading && !active ? <p>No readout is configured for this plate. Configure a measurement context before recording readout-specific roles.</p> : null}
    {active ? <>
      <label className="plate-rail__field"><span>Readout focus</span><select aria-label="Readout focus" className="plate-rail__input" value={active.key} disabled={saving} onChange={e => setFocus(e.target.value)}>
        {readouts.map(r => <option key={r.key} value={r.key}>{r.context.name} · {r.readout.label ?? r.readout.id}</option>)}
      </select></label>
      {selected ? <>
        <label className="plate-rail__field"><span>Group</span><select aria-label="Meaning group" className="plate-rail__input" value={selected.key} disabled={saving} onChange={e => setGroupKey(e.target.value)}>
          {choices.map(g => <option key={g.key} value={g.key}>{g.name}</option>)}
        </select></label>
        <p className="plate-meaning__membership">{selected.name}: {selected.wells.join(', ')}</p>
        <button type="button" className="plate-rail__secondary-btn" onClick={() => onHighlight(selected.wells)}>Highlight group on plate</button>
        <div className="plate-meaning__summary" aria-live="polite">
          {matching.length > 1 ? <p>Several designations are recorded for this group and readout. Review their records before revising.</p>
            : assignment ? <>
              {meaningStale ? <p role="status">The group or readout changed since this designation. Its original membership and basis remain in the declaration; review the updated group before applying meaning again.</p> : null}
              <p><strong>{meaningStale ? 'Previously recorded role:' : 'Intended role:'}</strong> {label(assignment.role_type)}</p>
              {meaningStale ? <p><strong>Originally designated wells:</strong> {assignment.subject_refs.map(r => r.label ?? r.id.split('#').pop()).join(', ')}</p> : null}
              <p><strong>Expected response:</strong> {assignment.expected_behavior && assignment.expected_behavior !== 'none' ? label(assignment.expected_behavior) : 'Not recorded'}</p>
              <p><strong>Why:</strong> {justification(assignment) || 'No justification recorded'}</p>
              {!assignment.source_versions ? <p>Source versions were not recorded for this older designation.</p> : null}
              <p><strong>Observed performance:</strong> A separate assessment is required.</p>
              <p><strong>Context checks:</strong> Not evaluated by this designation.</p>
              {assignment.generated_assertion_ref ? <a href={`/record/${encodeURIComponent(assignment.generated_assertion_ref.id)}`}>Declaration and linked evidence</a> : null}
              {assignment.supersedes_ref ? <p><a href={`/record/${encodeURIComponent(assignment.supersedes_ref.id)}`}>Previous designation</a></p> : null}
            </> : <p>No role assigned for this readout.</p>}
        </div>
        {!editing ? <button type="button" className="plate-rail__secondary-btn" disabled={loading || matching.length > 1 || saving} onClick={() => setEditing(true)}>{meaningStale ? 'Review updated group' : assignment ? 'Adjust meaning' : 'Record meaning'}</button> : <div className="plate-meaning__edit">
          <label className="plate-rail__field"><span>Intended role</span><select aria-label="Intended role" className="plate-rail__input" value={roleType} disabled={saving} onChange={e => setRoleType(e.target.value)}>
            <option value="">Choose a role</option>{roleOptions.map(role => <option key={role} value={role}>{label(role)}</option>)}
          </select></label>
          <label className="plate-rail__field"><span>Expected response</span><select aria-label="Expected response" className="plate-rail__input" value={expected} disabled={saving} onChange={e => setExpected(e.target.value)}>
            {expectationOptions.map(value => <option key={value} value={value}>{value === 'none' ? 'No expectation recorded' : label(value)}</option>)}
          </select></label>
          <label className="plate-rail__field"><span>Why this role?</span><textarea aria-label="Why this role?" className="plate-rail__textarea" value={why} disabled={saving} onChange={e => setWhy(e.target.value)} /></label>
          <p>Applies to {selected.name} for {active.context.name} · {active.readout.label ?? active.readout.id}. This records intended meaning; it does not assess whether the control worked.</p>
          <div className="plate-rail__field-row"><button type="button" className="plate-rail__primary-btn" disabled={!roleType || saving || loading} onClick={() => void save()}>{saving ? 'Saving…' : 'Save meaning'}</button>
            <button type="button" className="plate-rail__secondary-btn" disabled={saving} onClick={() => { setEditing(false); pending.current = null }}>Cancel</button></div>
        </div>}
      </> : <p>Select wells or choose an existing group to inspect its meaning.</p>}
    </> : null}
    {notice ? <p role="status">{notice}</p> : null}
    <button type="button" className="plate-rail__secondary-btn" disabled={loading || saving} onClick={() => void refresh()}>Reload recorded meaning</button>
  </div>
}
