import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  apiClient,
  type MeasurementContextRecord,
  type WellGroupRecord,
  type WellRoleAssignmentRecord,
} from '../../shared/api/client'
import { parseBiologyNotes } from '../lib/biologyMetadata'
import { isBiologyContext } from '../lib/readoutMetadata'

function toWellKey(subjectId: string): { labwareId: string; wellId: string } | null {
  const parts = subjectId.split('#')
  if (parts.length !== 2) return null
  const [labwareId, wellId] = parts
  if (!labwareId || !wellId) return null
  return { labwareId, wellId }
}

const ROLE_COLORS: Record<string, string> = {
  positive_control: '#d9480f',
  negative_control: '#1971c2',
  vehicle_control: '#e67700',
  blank: '#adb5bd',
  no_template_control: '#5f3dc4',
  housekeeping_control: '#2b8a3e',
  reference: '#7048e8',
  sample: '#2f9e44',
  unknown_sample: '#1c7ed6',
  standard: '#9c36b5',
  standard_curve: '#ae3ec9',
  internal_standard: '#0b7285',
  external_standard: '#099268',
  qc_sample: '#c2255c',
  calibrator: '#7c2d12',
}

export interface BiologyOverlayEntry {
  wellId: string
  color: string
  label: string
}

export interface BiologyAssignmentSummary {
  roleType: string
  label: string
  expectedBehavior?: string
  biologicalIntent?: string
}

/** Per-channel projection: the same wells can hold different roles on
 * different acquisition channels of the same plate (controls are bound to
 * (Context, Channel), never to well coordinates alone). */
export interface ChannelAssignmentSummary {
  contextId: string
  readoutDefRef?: { id: string; label?: string }
  roleType: string
  label: string
  assignmentId: string
}

export interface UseBiologyModeResult {
  contexts: MeasurementContextRecord[]
  activeContext: MeasurementContextRecord | null
  assignments: WellRoleAssignmentRecord[]
  allAssignments: WellRoleAssignmentRecord[]
  assignmentsByContext: Record<string, WellRoleAssignmentRecord[]>
  assignmentsByWell: Record<string, BiologyAssignmentSummary[]>
  /** wellId -> readoutDefRef id -> role summaries (channel-bound roles). */
  assignmentsByWellAndChannel: Record<string, Record<string, ChannelAssignmentSummary[]>>
  assignmentCounts: Record<string, Record<string, number>>
  totalAssignmentCount: number
  wellGroups: WellGroupRecord[]
  loading: boolean
  creatingContext: boolean
  error: string | null
  refresh: () => Promise<void>
  leftOverlayEntries: BiologyOverlayEntry[]
  rightOverlayEntries: BiologyOverlayEntry[]
}

export function useBiologyMode(args: {
  sourceLabwareId?: string
  targetLabwareId?: string
  enabled?: boolean
}): UseBiologyModeResult {
  const { sourceLabwareId, targetLabwareId, enabled = true } = args
  const [contexts, setContexts] = useState<MeasurementContextRecord[]>([])
  const [wellGroups, setWellGroups] = useState<WellGroupRecord[]>([])
  const [assignmentsByContext, setAssignmentsByContext] = useState<Record<string, WellRoleAssignmentRecord[]>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!enabled || !sourceLabwareId) {
      setContexts([])
      setWellGroups([])
      setAssignmentsByContext({})
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [contextResponse, wellGroupResponse] = await Promise.all([
        apiClient.listMeasurementContexts(sourceLabwareId),
        apiClient.listWellGroups(sourceLabwareId),
      ])
      // Viewing a plate must not invent equipment, a channel or a biological
      // context. Show the recorded contexts; setup remains an explicit action.
      const nextContexts = contextResponse.items

      setContexts(nextContexts)
      setWellGroups(wellGroupResponse.items)

      const assignmentResponses = await Promise.all(
        nextContexts.map(async (context) => ({
          contextId: context.id,
          response: await apiClient.listWellRoleAssignments(context.id),
        })),
      )
      setAssignmentsByContext(
        assignmentResponses.reduce<Record<string, WellRoleAssignmentRecord[]>>((acc, item) => {
          const superseded = new Set(item.response.items.map(a => a.supersedes_ref?.id).filter(Boolean))
          acc[item.contextId] = item.response.items.filter(a => !superseded.has(a.id))
          return acc
        }, {}),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load biology state')
    } finally {
      setLoading(false)
    }
  }, [enabled, sourceLabwareId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const activeContext = useMemo(
    () => contexts.find((context) => isBiologyContext(context)) || contexts[0] || null,
    [contexts],
  )

  const allAssignments = useMemo(
    () => Object.values(assignmentsByContext).flat(),
    [assignmentsByContext],
  )

  const assignments = useMemo(
    // This legacy view has no readout selector. Only a context with a single
    // readout has an unambiguous role projection; the plate panel handles
    // explicit readout focus for contexts with several readouts.
    () => activeContext?.readout_def_refs.length === 1
      ? (assignmentsByContext[activeContext.id] || []).filter(a => !a.readout_def_ref || a.readout_def_ref.id === activeContext.readout_def_refs[0]!.id)
      : [],
    [activeContext, assignmentsByContext],
  )

  const assignmentCounts = useMemo(
    () => Object.fromEntries(
      Object.entries(assignmentsByContext).map(([contextId, contextAssignments]) => [
        contextId,
        contextAssignments.reduce<Record<string, number>>((acc, assignment) => {
          acc[assignment.role_type] = (acc[assignment.role_type] || 0) + assignment.subject_refs.length
          return acc
        }, {}),
      ]),
    ),
    [assignmentsByContext],
  )

  const assignmentsByWell = useMemo(() => {
    const entries: Record<string, BiologyAssignmentSummary[]> = {}
    for (const assignment of assignments) {
      const parsedNotes = parseBiologyNotes(assignment.notes)
      for (const subject of assignment.subject_refs || []) {
        const key = subject.id
        entries[key] = entries[key] || []
        const summary: BiologyAssignmentSummary = {
          roleType: assignment.role_type,
          label: assignment.role_type.replace(/_/g, ' '),
          ...(assignment.expected_behavior ? { expectedBehavior: assignment.expected_behavior } : {}),
          ...(assignment.justification || parsedNotes.biologicalIntent ? { biologicalIntent: assignment.justification || parsedNotes.biologicalIntent } : {}),
        }
        if (!entries[key].some((item) =>
          item.roleType === summary.roleType
          && item.expectedBehavior === summary.expectedBehavior
          && item.biologicalIntent === summary.biologicalIntent,
        )) {
          entries[key].push(summary)
        }
      }
    }
    return entries
  }, [assignments])

  const assignmentsByWellAndChannel = useMemo(() => {
    const entries: Record<string, Record<string, ChannelAssignmentSummary[]>> = {}
    for (const [contextId, contextAssignments] of Object.entries(assignmentsByContext)) {
      for (const assignment of contextAssignments) {
        const readoutKey = assignment.readout_def_ref?.id ?? '__unbound__'
        for (const subject of assignment.subject_refs || []) {
          const parsed = toWellKey(subject.id)
          if (!parsed) continue
          const byChannel = entries[parsed.wellId] ?? (entries[parsed.wellId] = {})
          const list = byChannel[readoutKey] ?? (byChannel[readoutKey] = [])
          if (list.some(item => item.assignmentId === assignment.id)) continue
          list.push({
            contextId,
            ...(assignment.readout_def_ref ? { readoutDefRef: { id: assignment.readout_def_ref.id, ...(assignment.readout_def_ref.label ? { label: assignment.readout_def_ref.label } : {}) } } : {}),
            roleType: assignment.role_type,
            label: assignment.role_type.replace(/_/g, ' '),
            assignmentId: assignment.id,
          })
        }
      }
    }
    return entries
  }, [assignmentsByContext])

  const buildOverlayEntries = (labwareId: string | undefined): BiologyOverlayEntry[] => {
    if (!labwareId) return []
    const deduped = new Map<string, BiologyOverlayEntry>()
    for (const assignment of assignments) {
      for (const subject of assignment.subject_refs || []) {
        const parsed = toWellKey(subject.id)
        if (!parsed || parsed.labwareId !== labwareId) continue
        const key = `${parsed.wellId}:${assignment.role_type}`
        if (deduped.has(key)) continue
        deduped.set(key, {
          wellId: parsed.wellId,
          color: ROLE_COLORS[assignment.role_type] || '#fab005',
          label: assignment.role_type.replace(/_/g, ' '),
        })
      }
    }
    return Array.from(deduped.values())
  }

  return {
    contexts,
    activeContext,
    assignments,
    allAssignments,
    assignmentsByContext,
    assignmentsByWell,
    assignmentsByWellAndChannel,
    assignmentCounts,
    totalAssignmentCount: allAssignments.reduce((sum, assignment) => sum + assignment.subject_refs.length, 0),
    wellGroups,
    loading,
    creatingContext: false,
    error,
    refresh,
    leftOverlayEntries: buildOverlayEntries(sourceLabwareId),
    rightOverlayEntries: buildOverlayEntries(targetLabwareId),
  }
}
