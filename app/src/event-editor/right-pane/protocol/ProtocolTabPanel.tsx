import {purposes} from '../../../../../server/src/governance/WorkspaceTypes'
/**
 * ProtocolTabPanel — Protocol tab for the workspace right pane.
 *
 * Displays protocol steps when viewing a run:
 * - Run metadata header (editable run name, operator, mode, Play All)
 * - Step chips with number, label, and description
 * - Visibility toggle per step (ghost events onto deck)
 * - Play button per step (open execution modal)
 * - Settings display with isControlled indicator
 * - Execution metadata (timestamps, deviations) with editable completion time
 * - "Play All" button to execute all steps in sequence
 *
 * Steps are fetched from the run data via the API. The component
 * uses the existing ExecutionModal, ExecutionContext, and useExecutionState
 * patterns from the ExecutionTabPanel.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExecutionProvider, useExecution } from '../../execution/ExecutionContext'
import { StepExecutionModal } from '../../../components/StepExecutionModal'
import type { StepInfo } from '../../../components/StepExecutionModal'
import type { PlateEvent } from '../../../types/events'
import { updateExecutionState } from '../../../shared/api/execution'
import { apiClient, type ProtocolContextResponse } from '../../../shared/api/client'
import { SettingsPanel, type Setting } from './SettingsPanel'
import { useProtocolSelection, type ProtocolStepGraph } from '../../protocol/ProtocolSelectionContext'
import { StepInvestigationPanel, type LocalProtocolSetupRows } from './StepInvestigationPanel'
import { StepChipPrompt } from './StepChipPrompt'
import { StepIndicator } from './StepIndicator'
import {ProtocolNavPanel} from './ProtocolNavPanel'
import { ProtocolIdentity } from './ProtocolIdentity'
import { ProtocolLocalizationThread } from './ProtocolLocalizationThread'
import { SetupSectionWidget } from '../../../editor/taptab/widgets/LocalProtocolSetupWidgets'
import { BranchPicker } from '../../protocol/BranchPicker'
import { protocolRefsOf } from '../../../run/runProtocolRefs'
import { repointRunAttachment } from './repointRunAttachment'
import './protocolTabPanel.css'

/* ------------------------------------------------------------------ */
/* Types                                                                */
/* ------------------------------------------------------------------ */

/** Minimal shape of an event graph returned by the sub-graph API. */
interface EventGraph {
  id: string
  name?: string
  description?: string
  stepId?: string
  phaseId?: string
  events: Array<Record<string, unknown>>
  labwares: Array<Record<string, unknown>>
}

export interface ProtocolStep {
  /** Unique step identifier. */
  stepId: string
  /** Display order within the protocol. */
  ordinal: number
  /** Human-readable step label. */
  label: string
  /** Optional step description. */
  description?: string
  /** Base ProtocolStep kind (carried through so the AI's attached-protocol
   *  block (PROTO-AI-6) can cite it; absent on extracted-candidate steps). */
  kind?: string
  /** Whether this step is currently visible on the deck. */
  visible: boolean
  /**
   * Concentration-first quantity: the final working concentration of the material
   * in the well (e.g. { value: 10, unit: 'nM', basis: 'molar' }). When present the
   * recipe is stock- and scale-invariant — the UI shows this instead of a µL.
   */
  workingConcentration?: { value: number | string; unit?: string; basis?: string; raw?: string }
  /** Step settings with optional controlled indicators. */
  settings?: Array<{
    settingId: string
    label: string
    defaultValue: string
    isControlled?: boolean
  }>
  /** Execution provenance metadata. */
  executionMeta?: {
    startedAt: string
    completedAt?: string
    executedBy?: string
    deviationNote?: string
  }
  /** Uncertainty from the AI extraction. */
  uncertainty?: 'ambiguous' | 'inferred' | 'unresolved' | 'table-derived'
  /** Compiled sub-graph for this step (fetched on demand). */
  subGraph?: EventGraph
}

export interface ProtocolTabPanelProps {
  /** The run ID to fetch protocol steps for. Null means no active run context. */
  runId: string | null
  /** The study ID for workspace context. */
  studyId: string
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

/** A concise one-line title for a step, derived from its long-form label. */
function briefLabel(label: string | undefined): string | undefined {
  if (!label) return undefined
  const first = label.split(/\r?\n/)[0]?.trim()
  if (!first) return undefined
  return first.length > 88 ? `${first.slice(0, 88)}…` : first
}

/** Serialize a protocol's structured `steps` into the plain human-readable
 *  protocol text the one-shot localizer consumes. Each step contributes its
 *  label (which carries the long-form prose incl. any if/then branches) plus
 *  an optional description. Falls back to `humanStepsText` when present. */
export function protocolTextFromSource(
  payload: Record<string, unknown> | null | undefined,
  humanStepsText?: string | null,
): string {
  if (humanStepsText) return humanStepsText.trim()
  if (!payload) return ''
  const maybeHuman = payload.humanStepsText
  if (typeof maybeHuman === 'string' && maybeHuman.trim()) return maybeHuman.trim()
  const steps = payload.steps
  if (Array.isArray(steps)) {
    const lines = steps.map((s, i) => {
      const o = s && typeof s === 'object' && !Array.isArray(s) ? s as Record<string, unknown> : {}
      const label = typeof o.label === 'string' && o.label.trim() ? o.label.trim() : ''
      const description = typeof o.description === 'string' && o.description.trim() ? o.description.trim() : ''
      const ordinal = typeof o.ordinal === 'number' ? o.ordinal : i + 1
      const body = [label, description].filter(Boolean).join('\n')
      return body ? `${ordinal}. ${body}` : null
    }).filter((l): l is string => l !== null)
    if (lines.length) return lines.join('\n\n')
  }
  return ''
}

/** Fields the step chip + localized step need, regardless of data source. */
interface MappedStep {
  stepId?: string
  stepNumber?: number
  ordinal?: number
  title?: string
  label?: string
  text?: string
  notes?: string
  description?: string
  /** Base ProtocolStep kind from the /steps endpoint. */
  kind?: string
  /** Conc-first quantity on the step (may be nested under step.working_concentration). */
  workingConcentration?: unknown
  concentration?: unknown
  uncertainty?: ProtocolStep['uncertainty']
  materials?: string[]
  labware?: string[]
  equipment?: string[]
}

/**
 * Normalize a step's `working_concentration` (schema shape: { value, unit?, basis? },
 * or an extracted { raw, value?, unit? }) into the internal workingConcentration
 * display shape. Returns undefined when absent or unusable, so the chip falls back
 * to the legacy µL display.
 */
function toStepWorkingConcentration(raw: unknown): ProtocolStep['workingConcentration'] {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (typeof obj.value !== 'number' && typeof obj.value !== 'string') return undefined
  const value = obj.value
  const unit = typeof obj.unit === 'string' && obj.unit ? obj.unit : undefined
  const basis = typeof obj.basis === 'string' && obj.basis ? obj.basis : undefined
  const rawStr = typeof obj.raw === 'string' && obj.raw ? obj.raw : undefined
  return { value, ...(unit ? { unit } : {}), ...(basis ? { basis } : {}), ...(rawStr ? { raw: rawStr } : {}) }
}

/** Human-readable "10 nM" for a workingConcentration, or the raw text when available. */
export function formatWorkingConcentration(wc: NonNullable<ProtocolStep['workingConcentration']>): string {
  if (wc.raw) return wc.raw
  return `${String(wc.value)}${wc.unit ? ` ${wc.unit}` : ''}`
}

/**
 * Convert Ak protocol step into our internal ProtocolStep shape so the UI has
 * a consistent model regardless of data source. The `/api/protocols/{id}/steps`
 * path carries the full step text in `label`; the extraction path uses
 * `title`/`text` — map both.
 */
function toProtocolStep(step: MappedStep, index: number): ProtocolStep {
  const ordinal = step.ordinal ?? step.stepNumber ?? index + 1
  const working = toStepWorkingConcentration(step.workingConcentration ?? step.concentration)
  return {
    stepId: typeof step.stepId === 'string' && step.stepId ? step.stepId : `step-${step.stepNumber ?? index}`,
    ordinal,
    label: step.title ?? briefLabel(step.label ?? step.description) ?? `Step ${ordinal}`,
    description: step.text ?? step.label ?? step.description ?? step.notes,
    ...(typeof step.kind === 'string' && step.kind ? { kind: step.kind } : {}),
    visible: true,
    ...(working ? { workingConcentration: working } : {}),
    settings: [
      ...(step.materials ?? []).map((m, i) => ({
        settingId: `mat-${m}-${i}`,
        label: `Material ${i + 1}`,
        defaultValue: m,
      })),
      ...(step.labware ?? []).map((l, i) => ({
        settingId: `lab-${l}-${i}`,
        label: `Labware ${i + 1}`,
        defaultValue: l,
      })),
      ...(step.equipment ?? []).map((e, i) => ({
        settingId: `eq-${e}-${i}`,
        label: `Equipment ${i + 1}`,
        defaultValue: e,
      })),
    ].filter(Boolean),
    uncertainty: step.uncertainty,
  }
}

/**
 * Generate a default run name from the current date and protocol label.
 * e.g. "2026-07-29 Incubation Run"
 */
function defaultRunName(protocolLabel: string): string {
  const now = new Date()
  const dateStr = now.toISOString().slice(0, 10)
  return `${dateStr} ${protocolLabel} Run`
}

/**
 * Split a long-form (humanStepsText) protocol into ordinal-keyed sections on
 * lines starting with /^\s*\d+\./. Returns { } when nothing splits, so callers
 * fall back to the whole text keyed at 1.
 */
export function splitHumanSteps(text: string): Record<number, string> {
  const sections: Record<number, string> = {}
  let cur: number | null = null
  const buf: string[] = []
  const flush = () => {
    if (cur !== null) {
      const content = buf.join('\n').trim()
      if (content) sections[cur] = content
    }
    buf.length = 0
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(\d+)\.\s?(.*)$/)
    if (m) {
      flush()
      cur = parseInt(m[1], 10)
      if (m[2]) buf.push(m[2])
    } else {
      buf.push(line)
    }
  }
  flush()
  if (Object.keys(sections).length === 0) return { 1: text }
  return sections
}

/**
 * Extract the plate-setting sections (labwares/equipment/materials rows) from
 * a resolved protocol record. Returns null when the record is not a
 * local-protocol or declares no setup rows — so the Protocol tab only shows
 * the "This assay needs" block for local-protocol runs.
 */
export function extractLocalProtocolSetup(
  record: object | null | undefined,
): LocalProtocolSetupRows | null {
  const candidate = record as
    | (Record<string, unknown> & { payload?: unknown })
    | null
    | undefined
  const payload = (candidate?.payload ?? candidate) as Record<string, unknown> | null
  if (!payload || typeof payload !== 'object') return null
  if (payload.kind !== 'local-protocol') return null
  const pick = (v: unknown): Array<Record<string, unknown>> | undefined =>
    Array.isArray(v) && v.length > 0
      ? (v as Array<Record<string, unknown>>)
      : undefined
  const labwares = pick(payload.labwares)
  const equipment = pick(payload.equipment)
  const materials = pick(payload.materials)
  if (!labwares && !equipment && !materials) return null
  return {
    ...(labwares ? { labwares } : {}),
    ...(equipment ? { equipment } : {}),
    ...(materials ? { materials } : {}),
  }
}

/**
 * Derive read-only plate-setting rows from a UNIVERSAL protocol's declared
 * abstract roles (roles.labwareRoles / instrumentRoles / materialRoles). Used
 * as a fallback preview when a run is attached directly to a universal
 * protocol (no local protocol in the chain): the Protocol tab shows what the
 * assay needs in role form, so the biologist sees the setup surface before
 * specializing into a local protocol. Rows have no `ref` — a universal
 * protocol declares roles, not concrete bindings — and the section renders
 * read-only.
 */
export function extractUniversalProtocolSetup(
  record: object | null | undefined,
): LocalProtocolSetupRows | null {
  const candidate = record as
    | (Record<string, unknown> & { payload?: unknown })
    | null
    | undefined
  const payload = (candidate?.payload ?? candidate) as Record<string, unknown> | null
  if (!payload || typeof payload !== 'object') return null
  if (payload.kind !== 'protocol') return null
  const roles = payload.roles as Record<string, unknown> | undefined
  if (!roles || typeof roles !== 'object') return null
  const toRows = (v: unknown): Array<Record<string, unknown>> | undefined => {
    if (!Array.isArray(v)) return undefined
    const rows = (v as Array<Record<string, unknown>>).flatMap((r) => {
      const role = typeof r?.roleId === 'string' ? r.roleId : ''
      if (!role) return [] // a setup row without a role name is useless
      const description = typeof r?.description === 'string' ? r.description : ''
      return [{ role, ...(description ? { description } : {}) }]
    })
    return rows.length > 0 ? rows : undefined
  }
  const labwares = toRows(roles.labwareRoles)
  const equipment = toRows(roles.instrumentRoles)
  const materials = toRows(roles.materialRoles)
  if (!labwares && !equipment && !materials) return null
  return {
    ...(labwares ? { labwares } : {}),
    ...(equipment ? { equipment } : {}),
    ...(materials ? { materials } : {}),
  }
}

/**
 * Indices of draft setup rows that are GHOSTED SUGGESTIONS — seeded from the
 * inherited universal protocol's declared roles and not yet confirmed with a
 * concrete binding (`ref` absent). A row counts as a suggestion when its role
 * matches one of the universal protocol's declared role ids (`universalRoles`,
 * e.g. `labware_96_well_plate`) AND it has no ref yet. When the universal role
 * list is unknown (null/undefined), falls back to "no ref" — the seeding shape.
 * User-added rows (different role) are NOT suggestions. The Protocol tab
 * passes these to SetupSectionWidget so suggestions render with a dashed
 * "suggested" badge.
 */
export function setupSuggestionIndices(rows: unknown, universalRoles?: string[] | null): number[] {
  if (!Array.isArray(rows)) return []
  const roleSet = universalRoles && universalRoles.length > 0 ? new Set(universalRoles) : null
  return rows
    .map((r, i) => {
      const row = r as { role?: unknown; ref?: unknown } | null
      if (row?.ref) return -1
      if (roleSet) return typeof row?.role === 'string' && roleSet.has(row.role) ? i : -1
      return i // unknown universal roles — any unbound row is a pending suggestion
    })
    .filter((i) => i >= 0)
}

/**
 * Extract the declared abstract role ids from a universal protocol's `roles`
 * payload (labwareRoles / instrumentRoles / materialRoles → roleId), for the
 * suggestion matching in setupSuggestionIndices. Returns null when the record
 * has no roles.
 */
export function extractUniversalRoleIds(
  record: object | null | undefined,
): { labwares: string[]; equipment: string[]; materials: string[] } | null {
  const candidate = record as (Record<string, unknown> & { payload?: unknown }) | null | undefined
  const payload = (candidate?.payload ?? candidate) as Record<string, unknown> | null
  if (!payload || typeof payload !== 'object') return null
  const roles = payload.roles as Record<string, unknown> | undefined
  if (!roles || typeof roles !== 'object') return null
  const ids = (v: unknown): string[] =>
    Array.isArray(v)
      ? (v as Array<{ roleId?: unknown }>).map((r) => (typeof r?.roleId === 'string' ? r.roleId : '')).filter(Boolean)
      : []
  return {
    labwares: ids(roles.labwareRoles),
    equipment: ids(roles.instrumentRoles),
    materials: ids(roles.materialRoles),
  }
}

/**
 * Format a datetime-local value from an ISO string.
 * Converts "2026-07-29T10:30:00Z" → "2026-07-29T10:30"
 */
function toDatetimeLocal(isoStr: string): string {
  const d = new Date(isoStr)
  const pad = (n: number) => n.toString().padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/* ------------------------------------------------------------------ */
/* Icons                                                                */
/* ------------------------------------------------------------------ */

function PlayIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
      <path d="M8 5v14l11-7z" />
    </svg>
  )
}

function PlayAllIcon() {
  return (
    <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
      <path d="M8 5v14l11-7z" />
      <path d="M3 5v14l2-1V6z" opacity={0.5} />
    </svg>
  )
}

function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      {open ? (
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
        />
      ) : (
        <>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M13.875 18.625a9.513 9.513 0 01-5.3-1.77c-.385-.24-1.06-.24-1.445 0a9.513 9.513 0 01-5.3-1.77"
          />
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M3 3l18 18"
          />
        </>
      )}
    </svg>
  )
}

function WarningIcon() {
  return (
    <svg className="w-3.5 h-3.5 text-amber-500" fill="currentColor" viewBox="0 0 24 24">
      <path d="M12 2L1 21h22L12 2zm0 4v7m0 4v1" />
    </svg>
  )
}

function ClockIcon() {
  return (
    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m0 0h3v-3m-3 3V4a9 9 0 110 18 9 9 0 010-18z" />
    </svg>
  )
}

function PencilIcon() {
  return (
    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.07 4.458a1.5 1.5 0 01-2.122 0l-2.104-2.104a1.5 1.5 0 010-2.122l2.104-2.104a1.5 1.5 0 012.122 0l-1.414 1.414z" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 24 24">
      <path d="M9 16.17l-4.24-4.24 1.42-1.42L9 13.33l7.81-7.81 1.42 1.42z" />
    </svg>
  )
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className="w-3 h-3"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms ease' }}
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 6l6 6-6 6" />
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Uncertainty badge                                                    */
/* ------------------------------------------------------------------ */

const uncertaintyLabels: Record<string, string> = {
  ambiguous: 'Ambiguous',
  inferred: 'Inferred',
  unresolved: 'Unresolved',
  'table-derived': 'Table-derived',
}

function UncertaintyBadge({ uncertainty }: { uncertainty: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200"
      title={`Uncertainty: ${uncertainty}`}
    >
      <WarningIcon />
      {uncertaintyLabels[uncertainty] ?? uncertainty}
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Step chip component                                                  */
/* ------------------------------------------------------------------ */

interface StepChipProps {
  step: ProtocolStep
  isActive: boolean
  onToggle: () => void
  onPlay: () => void
  onSelect: () => void
  /** The step's human step text, carried with a localize prompt to the AI. */
  stepText?: string
  /** Fire when the per-step prompt box's Localize is clicked. */
  onLocalize?: (payload: { prompt: string; stepText: string }) => void
  /** Called when the completion timestamp is edited. */
  onCompletionChange?: (stepId: string, completedAt: string) => void
}

function StepChip({ step, isActive, onToggle, onPlay, onSelect, stepText, onLocalize, onCompletionChange }: StepChipProps) {
  const [editingTime, setEditingTime] = useState<string | null>(null)

  // Determine which timestamp to show: completedAt > startedAt
  const displayTime = step.executionMeta?.completedAt ?? step.executionMeta?.startedAt
  const isComplete = !!step.executionMeta?.completedAt

  const handleTimeBlur = () => {
    if (editingTime && editingTime !== toDatetimeLocal(displayTime ?? new Date().toISOString())) {
      onCompletionChange?.(step.stepId, new Date(editingTime).toISOString())
    }
    setEditingTime(null)
  }

  return (
    <div
      className="protocol-step-chip"
      data-active={isActive}
      onClick={() => onSelect()}
      style={{
        padding: '12px',
        background: isActive ? 'var(--cl-bg-elev-2)' : 'var(--cl-bg-elev)',
        border: `1px solid ${isActive ? 'var(--cl-accent)' : 'var(--cl-border)'}`,
        borderRadius: '6px',
        cursor: 'pointer',
        transition: 'background 100ms ease, border-color 100ms ease',
      }}
    >
      {/* Header row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 600, fontSize: '13px' }}>
              Step {step.ordinal}: {step.label}
            </span>
            {step.uncertainty && <UncertaintyBadge uncertainty={step.uncertainty} />}
            {isComplete && (
              <span
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
              >
                <CheckIcon /> Done
              </span>
            )}
          </div>
          {step.description && (
            <div
              style={{
                fontSize: '12px',
                color: 'var(--cl-text-dim)',
                marginTop: '2px',
                lineHeight: 1.4,
                display: '-webkit-box',
                WebkitLineClamp: 3,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {step.description}
            </div>
          )}
          {step.workingConcentration && (
            <div
              data-testid={`step-concentration-${step.stepId}`}
              style={{
                marginTop: '4px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--cl-accent)',
                background: 'color-mix(in srgb, var(--cl-accent) 8%, transparent)',
                border: '1px solid color-mix(in srgb, var(--cl-accent) 30%, transparent)',
                borderRadius: '999px',
                padding: '1px 8px',
                width: 'fit-content',
              }}
              title={`Final working concentration — the recipe north star, stock/scale-invariant`}
            >
              ≤ {formatWorkingConcentration(step.workingConcentration)}
            </div>
          )}
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: '4px', flexShrink: 0, alignItems: 'flex-start' }}>
          {/* Expand affordance — makes clear the chip opens the localization panel */}
          <button
            type="button"
            className="protocol-step-chip__expand"
            onClick={(e) => { e.stopPropagation(); onSelect() }}
            title={isActive ? 'Collapse step panel' : 'Click to localize this step'}
            aria-expanded={isActive}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '4px',
              padding: '4px 8px', fontSize: '11px', fontWeight: 600,
              color: isActive ? 'var(--cl-accent)' : 'var(--cl-text-dim)',
              background: 'transparent', border: `1px solid ${isActive ? 'var(--cl-accent)' : 'var(--cl-border)'}`,
              borderRadius: '4px', cursor: 'pointer',
            }}
          >
            <ChevronIcon open={isActive} />
            {isActive ? 'Collapse' : 'Localize'}
          </button>
          {/* Visibility toggle */}
          <label
            className="inline-flex items-center gap-1 cursor-pointer"
            style={{ fontSize: '11px', color: 'var(--cl-text-dim)', padding: '4px 0' }}
            title={step.visible ? 'Hide step events' : 'Show step events'}
          >
            <input
              type="checkbox"
              checked={step.visible}
              onChange={(e) => { e.stopPropagation(); onToggle(); }}
              onClick={(e) => e.stopPropagation()}
            />
            <EyeIcon open={step.visible} />
          </label>

          {/* Play button */}
          <button
            className="inline-flex items-center gap-1"
            style={{
              padding: '4px 10px',
              fontSize: '11px',
              fontWeight: 600,
              background: isComplete ? 'var(--cl-border)' : 'var(--cl-accent)',
              color: isComplete ? 'var(--cl-text-dim)' : '#fff',
              border: 'none',
              borderRadius: '4px',
              cursor: isComplete ? 'default' : 'pointer',
              transition: 'opacity 100ms ease',
              opacity: isComplete ? 0.5 : 1,
            }}
            onClick={(e) => {
              e.stopPropagation()
              if (!isComplete) onPlay()
            }}
            title={isComplete ? 'Step already completed' : `Execute step ${step.ordinal}`}
          >
            <PlayIcon />
            Play
          </button>
        </div>
      </div>

      {/* Settings section */}
      {step.settings && step.settings.length > 0 && (
        <div style={{ marginTop: '8px', padding: '8px', background: 'var(--cl-bg)', borderRadius: '4px' }}>
          <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--cl-text-dim)', marginBottom: '4px' }}>
            Materials & Equipment
          </div>
          {step.settings.map((setting) => (
            <div key={setting.settingId} style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ color: 'var(--cl-text-dim)' }}>{setting.label}:</span>
              <span>{setting.defaultValue}</span>
              {setting.isControlled && (
                <span style={{ color: 'var(--cl-error)', fontSize: '10px' }} title="Controlled parameter">
                  🔒
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Execution metadata */}
      {step.executionMeta && (
        <div style={{ marginTop: '8px', fontSize: '11px', color: 'var(--cl-text-dim)', display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div>
            Started: {new Date(step.executionMeta.startedAt).toLocaleString()}
            {step.executionMeta.executedBy && <span> by {step.executionMeta.executedBy}</span>}
          </div>
          {step.executionMeta.completedAt && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <ClockIcon />
              {editingTime === step.stepId ? (
                <input
                  type="datetime-local"
                  value={toDatetimeLocal(step.executionMeta.completedAt)}
                  onChange={(e) => {
                    e.stopPropagation()
                    setEditingTime(step.stepId)
                    // Update on change with debounce handled by blur
                    onCompletionChange?.(step.stepId, new Date(e.target.value).toISOString())
                  }}
                  onBlur={handleTimeBlur}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleTimeBlur()
                    if (e.key === 'Escape') setEditingTime(null)
                  }}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    fontSize: '11px',
                    color: 'var(--cl-text-dim)',
                    background: 'var(--cl-bg)',
                    border: '1px solid var(--cl-border)',
                    borderRadius: '3px',
                    padding: '2px 4px',
                    cursor: 'pointer',
                  }}
                />
              ) : (
                <span
                  onClick={(e) => {
                    e.stopPropagation()
                    setEditingTime(step.stepId)
                  }}
                  style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                  title="Click to edit completion time"
                >
                  Completed: {new Date(step.executionMeta.completedAt).toLocaleString()}
                  <PencilIcon />
                </span>
              )}
            </div>
          )}
          {step.executionMeta.deviationNote && (
            <div style={{ color: 'var(--cl-warning)', fontStyle: 'italic' }}>
              Deviation: {step.executionMeta.deviationNote}
            </div>
          )}
        </div>
      )}

      {/* Per-step prompt box — visible only when the step chip is highlighted.
          Localize sends { prompt, stepText } so the AI ghosts an event graph
          for this step's realization. */}
      <StepChipPrompt active={isActive} stepText={stepText} onLocalize={onLocalize} />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Loading / error states                                               */
/* ------------------------------------------------------------------ */

function LoadingState() {
  return (
    <div style={{ padding: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ color: 'var(--cl-text-dim)', fontSize: '13px' }}>Loading protocol…</div>
    </div>
  )
}

function ErrorState({ error }: { error: string }) {
  return (
    <div style={{ padding: '16px', color: 'var(--cl-error)', fontSize: '13px' }}>
      Failed to load protocol: {error}
    </div>
  )
}

function EmptyState() {
  return (
    <div style={{ padding: '16px', color: 'var(--cl-text-dim)', fontSize: '13px' }}>
      No protocol steps found for this run.
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Run metadata header                                                  */
/* ------------------------------------------------------------------ */

interface RunHeaderProps {
  runId: string
  stepCount: number
  mode: 'planning' | 'executing'
  onToggleMode: () => void
  operatorName: string
  runName: string
  onRunNameChange: (name: string) => void
  onPlayAll: () => void
  /** Set when a server-authoritative run start was rejected (controlled-use gate). */
  executionError?: string | null
}

function RunHeader({
  runId,
  stepCount,
  mode,
  onToggleMode,
  operatorName,
  runName,
  onRunNameChange,
  onPlayAll,
  executionError,
}: RunHeaderProps) {
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(runName)

  useEffect(() => {
    setDraftName(runName)
  }, [runName])

  const handleNameBlur = () => {
    if (draftName.trim() && draftName !== runName) {
      onRunNameChange(draftName.trim())
    } else {
      setDraftName(runName)
    }
    setEditingName(false)
  }

  const isPlanning = mode === 'planning'

  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '12px', flexWrap: 'wrap' }}>
      {/* Left: run name + metadata */}
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* Editable run name */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <h3 style={{ fontSize: '14px', margin: 0, fontWeight: 600, flex: 1 }}>
            {editingName ? (
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={handleNameBlur}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleNameBlur()
                  if (e.key === 'Escape') { setDraftName(runName); setEditingName(false) }
                }}
                autoFocus
                onClick={(e) => e.stopPropagation()}
                style={{
                  fontSize: '14px',
                  fontWeight: 600,
                  width: '100%',
                  background: 'transparent',
                  border: '1px solid var(--cl-accent)',
                  borderRadius: '3px',
                  padding: '2px 4px',
                  outline: 'none',
                }}
              />
            ) : (
              <span
                onClick={() => { setEditingName(true); setDraftName(runName) }}
                style={{ cursor: 'pointer', borderBottom: '1px dashed var(--cl-text-dim)' }}
                title="Click to edit run name"
              >
                {runName}
              </span>
            )}
          </h3>
        </div>
        <p style={{ fontSize: '11px', color: 'var(--cl-text-dim)', margin: '2px 0 0' }}>
          Run: {runId} · {stepCount} steps · Operator: {operatorName}
        </p>
      </div>

      {/* Right: mode indicator + Play All */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        {/* Mode indicator */}
        <button
          onClick={onToggleMode}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '4px 10px',
            fontSize: '11px',
            fontWeight: 600,
            border: 'none',
            borderRadius: '9999px',
            cursor: 'pointer',
            background: isPlanning ? 'var(--cl-bg-elev-2)' : 'rgba(16, 185, 129, 0.15)',
            color: isPlanning ? 'var(--cl-text-dim)' : '#059669',
            transition: 'background 150ms ease, color 150ms ease',
          }}
          title={isPlanning ? 'Click to start executing' : 'Click to return to planning'}
        >
          <span
            style={{
              width: '6px',
              height: '6px',
              borderRadius: '50%',
              background: isPlanning ? 'var(--cl-text-dim)' : '#10b981',
              display: 'inline-block',
              transition: 'background 150ms ease',
            }}
          />
          {isPlanning ? 'Planning' : 'Executing'}
        </button>

        {/* Play All button — disabled in plan mode */}
        <button
          className="inline-flex items-center gap-1.5"
          style={{
            padding: '6px 12px',
            fontSize: '12px',
            fontWeight: 600,
            background: isPlanning ? 'var(--cl-bg-elev-2)' : 'var(--cl-accent)',
            color: isPlanning ? 'var(--cl-text-dim)' : '#fff',
            border: 'none',
            borderRadius: '4px',
            cursor: isPlanning ? 'default' : 'pointer',
            opacity: isPlanning ? 0.4 : 1,
            transition: 'opacity 150ms ease, background 150ms ease',
          }}
          onClick={() => !isPlanning && onPlayAll()}
          title={isPlanning ? 'Switch to Executing mode to play all steps' : 'Execute all remaining steps'}
          disabled={isPlanning}
        >
          <PlayAllIcon />
          Play All
        </button>
      </div>

      {/* Controlled-use gate rejection — why the run stayed in planning. */}
      {executionError && (
        <div
          role="alert"
          style={{
            marginTop: '8px',
            padding: '6px 10px',
            fontSize: '11px',
            borderRadius: '6px',
            background: 'rgba(201, 42, 42, 0.08)',
            color: '#c92a2a',
            border: '1px solid rgba(201, 42, 42, 0.25)',
          }}
        >
          {executionError}
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Inner panel (uses ExecutionProvider)                                 */
/* ------------------------------------------------------------------ */

/**
 * The run rail's "Bind step graph" contract (M2 protocol-spine seams): the
 * rail focuses the step and dispatches 'cl:protocol-step-bind'; whoever owns
 * the pinning surface listens and opens it for the named step. Events naming
 * ANOTHER run (or carrying no stepId) are ignored — the listener never binds
 * a step it was not asked to.
 */
export function useProtocolStepBindEvent(runId: string | undefined, onBind: (stepId: string) => void) {
  const callback = useRef(onBind)
  callback.current = onBind
  useEffect(() => {
    const onEvent = (event: Event) => {
      const detail = (event as CustomEvent).detail as { runId?: string; protocolId?: string; stepId?: string } | undefined
      if (!detail?.stepId) return
      if (detail.runId && detail.runId !== runId) return
      callback.current(detail.stepId)
    }
    window.addEventListener('cl:protocol-step-bind', onEvent)
    return () => window.removeEventListener('cl:protocol-step-bind', onEvent)
  }, [runId])
}

function ProtocolTabPanelInner({ runId, studyId }: ProtocolTabPanelProps) {
  // No run context — can't fetch protocol steps or attach a protocol.
  // Show a helpful message directing the user to open a run first.
  if (!runId) {
    return (
      <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--cl-text)' }}>
          No run selected
        </div>
        <p style={{ fontSize: '12px', color: 'var(--cl-text-dim)', lineHeight: 1.4 }}>
          Open a run from the{' '}
          <strong style={{ color: 'var(--cl-text)' }}>Find</strong> tab to
          see protocol steps here, or select a protocol to attach to a run.
        </p>
      </div>
    )
  }

  const navigate = useNavigate()
  const [steps, setSteps] = useState<ProtocolStep[]>([])
  const protocolSelection = useProtocolSelection()
  const activeStepId = protocolSelection?.activeStepId ?? null
  const setActiveStepId = protocolSelection?.setActiveStepId ?? (() => {})
  const visibleSteps = protocolSelection?.visibleSteps ?? new Set<string>()
  const toggleStepVisibility = protocolSelection?.toggleStepVisibility ?? (() => {})
  const setVisibleSteps = protocolSelection?.setVisibleSteps ?? (() => {})
  const setContextSteps = protocolSelection?.setSteps ?? (() => {})
  const contextStepGraphs = protocolSelection?.stepGraphs ?? {}
  const setContextStepGraph = protocolSelection?.setStepGraph ?? (() => {})
  // Single-step investigate mode: the focused step's realization is isolated
  // on the deck (concept→realization focus), driven by ProtocolSelectionContext.
  const focusedStep = protocolSelection?.focusedStep ?? null
  const setFocusedStep = protocolSelection?.setFocusedStep ?? (() => {})
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [noProtocol, setNoProtocol] = useState(false)
  const [protocolContext, setProtocolContext] = useState<ProtocolContextResponse | null>(null)
  const [refetchTrigger, setRefetchTrigger] = useState(0)
  // The protocol id whose steps we show (run → plannedRunRef → protocolRef) —
  // needed to commit a step's realization (patchStepSubgraph) by protocol.
  const [stepsProtocolId, setStepsProtocolId] = useState<string | null>(null)
  // The ATTACHED protocol (run → plannedRunRef → protocolRef) — its name labels
  // this tab and its record metadata is revealed on hover (ProtocolIdentity).
  const [attachedProtocol, setAttachedProtocol] = useState<{ recordId: string; title?: string } | null>(null)
  // (The protocol picker used to live here: a search box + ProtocolSelector.
  // It is retired — plan 2026-09-19_121028 D4: attach and change belong to the
  // run workspace's left Protocol rail. This panel edits the ATTACHED protocol.)
  // Plate-setting sections declared on the run's local protocol (if the
  // attached protocol is an LPR-*). Rendered above the step chips and fed to
  // each StepLocalizationPane as read-only localization context.
  const [localProtocolId, setLocalProtocolId] = useState<string | null>(null)
  const [localSetup, setLocalSetup] = useState<LocalProtocolSetupRows | null>(null)
  // True when the setup rows shown are a read-only PREVIEW derived from a
  // universal protocol's declared roles (run attached directly to a universal
  // protocol, no local protocol in the chain) — as opposed to concrete rows
  // stored on an LPR (editable, persisted back to the record).
  const [setupIsPreview, setSetupIsPreview] = useState(false)
  // The universal protocol behind a preview (or freshly-resolved) setup — used
  // by the auto-specialize effect to know which universal protocol to draft
  // from when the attached method is not yet a local protocol.
  const [universalProtocolId, setUniversalProtocolId] = useState<string | null>(null)
  const [universalProtocolTitle, setUniversalProtocolTitle] = useState<string | null>(null)
  const [oneShotSourceText, setOneShotSourceText] = useState<string>('')
  // Declared abstract role ids of the attached universal protocol (from the
  // LPR's inherits_from parent, or the record itself in preview mode) — used
  // to mark which draft rows are still ghosted "suggestions" from it.
  const [universalRoleIds, setUniversalRoleIds] = useState<{ labwares: string[]; equipment: string[]; materials: string[] } | null>(null)


  // D–E requirement (run-10 residual): a failed save / re-point / attach must be
  // VISIBLE and offer recovery — never swallowed into console.warn while the UI
  // reports success. `saveFailure` carries the message + a retry closure.
  const [saveFailure, setSaveFailure] = useState<{ message: string; retry: () => void } | null>(null)
  const reportSaveFailure = useCallback((message: string, retry: () => void) => {
    setSaveFailure({ message, retry })
  }, [])

  // Step settings keyed by stepId (fetched on demand when a step is selected)
  const [stepSettings, setStepSettings] = useState<Record<string, Setting[]>>({})

  // Phase D: long-form protocol text (humanStepsText) + the currently expanded
  // step's detail pane. Selecting a step drives the deck ghost (current highlight).
  const [humanStepsText, setHumanStepsText] = useState<string | null>(null)
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null)

  // When a step expands, scroll its localization panel into view so the panel
  // (which can be taller than the right-pane scroller) is never left off-screen.
  const expandedPanelRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (expandedStepId) {
      // Defer one frame so the panel has mounted before measuring.
      requestAnimationFrame(() => {
        // block:'center' keeps the panel's actionable middle (accept/redraft +
        // prompt + Localize) in view even when the panel is taller than the
        // right-pane scroller.
        expandedPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
    }
  }, [expandedStepId])

  // Step execution modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [pendingStep, setPendingStep] = useState<ProtocolStep | null>(null)

  // Per-step prompt → when the user clicks Localize in a StepChip's prompt box,
  // this holds the instruction for the expanded StepInvestigationPanel to
  // auto-send (revealing its inline AI) so { prompt + stepText } reach the model.
  const [stepInitialInstruction, setStepInitialInstruction] = useState<{ stepId: string; instruction: string } | null>(null)

  const handleStepLocalize = useCallback(
    (stepId: string, instruction: string) => {
      // Ensure the step is active + expanded so its investigation panel is mounted.
      setActiveStepId(stepId)
      setExpandedStepId(stepId)
      setStepInitialInstruction({ stepId, instruction })
    },
    [setActiveStepId, setExpandedStepId],
  )

  // The run rail's "Bind step graph" action dispatches 'cl:protocol-step-bind'
  // (ProtocolNavPanel): expand this step's investigation surface — the ONE
  // existing picker/write path that pins the step's subGraphRef — so the
  // scientist can bind from the rail without a second writer.
  useProtocolStepBindEvent(runId, (stepId) => {
    setActiveStepId(stepId)
    setExpandedStepId(stepId)
  })

  // Run metadata state
  const [intendedUse, setIntendedUse] = useState('')
  useEffect(() => setIntendedUse(''), [runId])
  const [runName, setRunName] = useState('')
  const [mode, setMode] = useState<'planning' | 'executing'>('planning')

  // Execution context — provides start/complete execution lifecycle
  const { state: execState, startExecution, setStep: setExecStep, abortExecution } = useExecution()

  const [accepted, acknowledge] = useState(false)
  useEffect(() => acknowledge(false), [execState.confirmation, intendedUse, runId])
  const confirmation = execState.confirmation?.runId === runId && execState.confirmation?.purpose === intendedUse
    ? execState.confirmation.codes : undefined
  const acknowledgements = accepted ? confirmation : undefined

  // Sync mode with execution context
  useEffect(() => {
    if (execState.isActive && mode === 'planning') {
      setMode('executing')
    } else if (!execState.isActive && mode === 'executing') {
      setMode('planning')
    }
  }, [execState.isActive, mode])

  // Derive operator name from execution metadata or default
  const operatorName = useMemo(() => {
    return execState.metadata?.operatorName ?? 'Operator'
  }, [execState.metadata?.operatorName])

  // Generate default run name on mount
  useEffect(() => {
    if (!runName) {
      setRunName(defaultRunName('Protocol'))
    }
  }, [runName])

  // Fetch protocol steps on mount
  useEffect(() => {
    let cancelled = false

    async function fetchSteps() {
      if (!runId) return
      setIsLoading(true)
      setError(null)

      // Resolve the run's attached protocol id: run → plannedRunRef (PLR) →
      // protocolRef. `/api/protocols/{id}/steps` requires a PROTOCOL id, not
      // the run id (which would 400 NOT_A_PROTOCOL and hide the steps).
      let protocolId: string | null = null
      // Ref label from the run's chain — shown as the protocol name until the
      // protocol record itself lands (see ProtocolIdentity).
      let protocolRefLabel: string | null = null
      try {
        const runEnv = await apiClient.getRecord(runId)
        const rp = (runEnv?.payload ?? runEnv) as Record<string, unknown> | null
        // The canonical attachment (workbench attach, runProtocolList.ts) writes
        // `localProtocolRefs` on the run itself. Read it with the SAME precedence
        // as the run rail (runProtocolRefs.protocolRefsOf) BEFORE the legacy
        // planned-run chain, so a workbench-attached local protocol resolves here
        // too — otherwise this tab reported "No protocol is attached" for the very
        // attachment the rail was showing (PROTO-SPINE: tab/rail ref divergence).
        const direct = protocolRefsOf(rp)[0]
        if (direct) {
          protocolId = direct.id
          if (direct.label) protocolRefLabel = direct.label
        }
        if (!protocolId) {
          const plr = rp?.plannedRunRef as { id?: string } | undefined
          if (plr?.id) {
            const plrEnv = await apiClient.getRecord(plr.id)
            const pp = (plrEnv?.payload ?? plrEnv) as Record<string, unknown> | null
            const protoRef = (pp?.protocolRef ?? pp?.sourceRef) as { id?: string; label?: string } | undefined
            if (typeof protoRef?.id === 'string') protocolId = protoRef.id
            if (typeof protoRef?.label === 'string') protocolRefLabel = protoRef.label
          }
        }
      } catch {
        // resolution failed — fall back to the run id below
      }
      // Fetch the attached protocol's record ONCE, up front: (1) its
      // plate-setting sections (when it is a local-protocol / LPR-*), rendered
      // above the step chips and riding in every localization prompt; (2) any
      // long-form text; and (3) for an LPR, the inherited universal protocol's
      // id — `/api/protocols/{id}/steps` only accepts a UNIVERSAL protocol id
      // (400 NOT_A_PROTOCOL for an LPR), so steps are fetched from the
      // inherited protocol.
      const attachedId = protocolId ?? runId
      let stepsId = attachedId
      let resolvedSetup: LocalProtocolSetupRows | null = null
      let resolvedIsPreview = false
      let resolvedUniversalId: string | null = null
      let resolvedUniversalTitle: string | null = null
      let resolvedRoleIds: { labwares: string[]; equipment: string[]; materials: string[] } | null = null
      // Identity of the ATTACHED protocol (the chain run → PLR → protocolRef),
      // for the ProtocolIdentity line. Distinct from `resolvedUniversalId`,
      // which is the universal protocol when the run is attached directly to
      // one — a local protocol is what a specialized run actually executes.
      let resolvedProtocolKind: string | null = null
      let resolvedProtocolTitle: string | null = null
      try {
        const env = await apiClient.getRecord(attachedId)
        if (!cancelled) {
          const pp = (env?.payload ?? env) as Record<string, unknown> | null
          const t = pp?.humanStepsText
          if (typeof t === 'string') setHumanStepsText(t)
          if (pp?.kind === 'protocol' || pp?.kind === 'local-protocol') {
            resolvedProtocolKind = pp.kind
            resolvedProtocolTitle = typeof pp.title === 'string' ? pp.title : null
          }
          resolvedSetup = extractLocalProtocolSetup(env)
          if (pp?.kind === 'local-protocol') {
            const inh = pp?.inherits_from as { id?: string } | undefined
            if (typeof inh?.id === 'string') stepsId = inh.id
          } else if (pp?.kind === 'protocol') {
            // Run attached DIRECTLY to a universal protocol (no local
            // protocol in the chain): show the declared roles as a read-only
            // "This assay needs" preview so the setup surface is visible
            // before the run is specialized into an LPR. Also capture this
            // universal protocol's steps as the one-shot source text, so the
            // one-shot thread is usable even without a humanStepsText field.
            const preview = extractUniversalProtocolSetup(env)
            if (preview) {
              resolvedSetup = preview
              resolvedIsPreview = true
              resolvedUniversalId = attachedId
              if (typeof pp?.title === 'string') resolvedUniversalTitle = pp.title
              resolvedRoleIds = extractUniversalRoleIds(env)
              setOneShotSourceText(protocolTextFromSource(pp, humanStepsText))
            }
          }
        }
      } catch {
        // non-fatal — step detail stays collapsed; no setup sections shown
      }
      if (!cancelled) {
        if (resolvedSetup) {
          setLocalProtocolId(resolvedIsPreview ? null : attachedId)
          setLocalSetup(resolvedSetup)
          setSetupIsPreview(resolvedIsPreview)
        } else {
          // The run's ATTACHMENT is the canonical method identity even when the
          // LPR carries no plate-setting rows (setup rows are a UI-preview
          // concern): a step realization must commit to the attached local
          // method — the universal parent's frozen revision is exactly what the
          // run's effective view pins, so a parent write could never be seen.
          setLocalProtocolId(resolvedIsPreview ? null : resolvedProtocolKind === 'local-protocol' ? attachedId : null)
          setLocalSetup(null)
          setSetupIsPreview(false)
        }
        setUniversalProtocolId(resolvedUniversalId)
        setUniversalProtocolTitle(resolvedUniversalTitle)
        setUniversalRoleIds(resolvedRoleIds)
        setStepsProtocolId(stepsId)
        setAttachedProtocol(
          resolvedProtocolKind
            ? {
                recordId: attachedId,
                ...(resolvedProtocolTitle ?? protocolRefLabel
                  ? { title: (resolvedProtocolTitle ?? protocolRefLabel) as string }
                  : {}),
              }
            : null,
        )
      }

      // For an LPR, the long-form text lives on the INHERITED universal
      // protocol (the steps are read from it too) — fetch it once.
      if (!cancelled && stepsId !== attachedId) {
        try {
          const parentEnv = await apiClient.getRecord(stepsId)
          if (!cancelled) {
            const pp = (parentEnv?.payload ?? parentEnv) as Record<string, unknown> | null
            const t = pp?.humanStepsText
            if (typeof t === 'string') setHumanStepsText(t)
            // The LPR's declared role ids come from the INHERITED universal
            // protocol — needed to mark which draft rows are still ghosted
            // "suggestions" from it. (Arrives after the first state-update
            // block, so set it here explicitly.)
            resolvedRoleIds = extractUniversalRoleIds(parentEnv)
            setUniversalRoleIds(resolvedRoleIds)
          }
        } catch {
          // non-fatal — step detail just stays collapsed
        }
      }

      try {
        // Try to get protocol steps from the run's protocol context
        const res = await fetch(`/api/protocols/${stepsId}/steps`)
        if (!res.ok) {
          // Fallback 1: try the extraction API
          const extRes = await fetch(`/api/extractions/${runId}/protocol-steps`)
          if (!extRes.ok) {
            // Fallback 2: try getting the protocol candidate from the run
            const fallbackRes = await fetch(`/api/runs/${runId}/protocol-candidate`)
            if (!fallbackRes.ok) {
              throw new Error(`Failed to load protocol steps (${res.status} / ${extRes.status} / ${fallbackRes.status})`)
            }
            const fallbackData = await fallbackRes.json()
            const candidateSteps = fallbackData?.candidate?.steps ?? fallbackData?.steps ?? []
            if (!cancelled) {
              setSteps(candidateSteps.map((s: any, i: number) => toProtocolStep(s, i)))
              setError(null)
            }
          } else {
            const extData = await extRes.json()
            const extSteps = extData?.steps ?? extData ?? []
            if (!cancelled) {
              setSteps(extSteps.map((s: any, i: number) => toProtocolStep(s, i)))
              setError(null)
            }
          }
        } else {
          const data = await res.json()
          const rawSteps = data?.steps ?? data ?? []
          if (!cancelled) {
            setSteps(rawSteps.map((s: any, i: number) => toProtocolStep(s, i)))
          }
          if (typeof data?.humanStepsText === 'string') {
            if (!cancelled) setHumanStepsText(data.humanStepsText)
          }
          // When the steps endpoint doesn't carry the text, the record fetch
          // below (loadProtocolRecordExtras) fills it in.
        }
      } catch (err) {
        if (!cancelled) {
          // All three endpoints failed — no protocol is attached to this run.
          // Show the protocol selector instead of an error.
          setError(null)
          setNoProtocol(true)
          setSteps([])
          setAttachedProtocol(null)
          try {
            const ctx = await apiClient.getProtocolContext({ studyId })
            if (!cancelled) setProtocolContext(ctx)
          } catch {
            // If context fetch also fails, selector will show empty state
          }
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void fetchSteps()
    return () => { cancelled = true }
  }, [runId, refetchTrigger])

  // Initialize visibleSteps when steps are first loaded — all steps
  // default to visible so their events ghost onto the canvas. Also publish
  // the step concept list to the shared ProtocolSelectionContext so the left
  // navigation rail (ProtocolNavPanel) renders the same steps.
  useEffect(() => {
    if (steps.length > 0 && visibleSteps.size === 0) {
      setVisibleSteps(steps.map(s => s.stepId))
    }
    setContextSteps(steps.map((s, i) => ({
      stepId: s.stepId,
      label: s.label ?? s.description ?? `Step ${s.ordinal ?? i + 1}`,
      ordinal: s.ordinal ?? i + 1,
      ...(typeof s.description === 'string' && s.description.trim() ? { description: s.description } : {}),
      ...(s.kind ? { kind: s.kind } : {}),
    })))
  }, [steps, visibleSteps.size, setVisibleSteps, setContextSteps])

  /**
   * Persist a changed plate-setting section back to the run's local-protocol
   * record and refresh the in-memory copy. Read-modify-write on the full
     * payload so concurrent edits to other fields survive.
     */
     // (Defined after ensureLocalProtocolDraft so a universal-attached run's first
     //  edit can mint an LPR draft before persisting.)

  /**
   * Ensure the run's attached method is a DRAFT LOCAL PROTOCOL (LPR) so the
   * Protocol tab is always an editable draft, never a read-only view of a
   * universal protocol. When the run is attached directly to a universal
   * protocol (no localProtocolRef on the run), create an LPR seeded from the
   * universal protocol's declared roles (the "suggestions") and RE-POINT the
   * existing planned-run + run at it in place (PLR protocolRef/sourceRef →
   * localProtocolRef; run.localProtocolRef set; sourceType=local-protocol) —
   * no new PLR/EVG, so the deck, steps and method graph are preserved.
   * No-op when the run already has a local protocol (or lacks the study/
   * experiment links the server requires).
   */
  const ensureLocalProtocolDraft = useCallback(
    async (universal: { id: string; title?: string }) => {
      const runEnv = await apiClient.getRecord(runId)
      const rp = (runEnv?.payload ?? runEnv) as Record<string, unknown> | null
      if (!rp || rp.kind !== 'run') return
      if (rp.localProtocolRef) return // already on an LPR — nothing to do
      const studyId = typeof rp.studyId === 'string' ? rp.studyId : undefined
      const experimentId = typeof rp.experimentId === 'string' ? rp.experimentId : undefined
      if (!studyId || !experimentId) return
      const plrId = (rp.plannedRunRef as { id?: string } | undefined)?.id
      if (!plrId) return

      // 1. Create the draft local protocol, seeded from the inherited roles.
      const spec = await apiClient.specializeProtocolForExperiment({
        protocolId: universal.id,
        studyId,
        experimentId,
        title: `${universal.title ?? universal.id} (lab draft)`,
      })
      const lprId = spec?.record?.recordId ?? null
      if (!lprId) return
      const lprRef = { kind: 'record', id: lprId, type: 'local-protocol' }

      // 2. Re-point the EXISTING planned-run at the LPR in place.
      try {
        const plrEnv = await apiClient.getRecord(plrId)
        const pp = (plrEnv?.payload ?? plrEnv) as Record<string, unknown> | null
        if (pp && pp.kind === 'planned-run') {
          const plrPayload: Record<string, unknown> = {
            ...pp,
            sourceType: 'local-protocol',
            sourceRef: lprRef,
            localProtocolRef: lprRef,
          }
          delete plrPayload.protocolRef // universal ref is replaced by the LPR
          await apiClient.updateRecord(plrId, plrPayload)
        }
      } catch (err) {
        reportSaveFailure(
          `The planned run could not be re-pointed at the new local method (${String((err as Error)?.message ?? err)}). Nothing was attached — retry to try again.`,
          () => void ensureLocalProtocolDraft({ id: universal.id, ...(universal.title ? { title: universal.title } : {}) }),
        )
        return
      }

      // 3. Attach the LPR to the run and resync the tab (steps re-fetch from
      //    the LPR's inherited universal protocol; setup becomes editable).
      try {
        await apiClient.updateRecord(runId, {
          ...rp,
          localProtocolRef: lprRef,
          updatedAt: new Date().toISOString(),
        })
      } catch (err) {
        reportSaveFailure(
          `The local method could not be attached to the run (${String((err as Error)?.message ?? err)}). The method exists but this run is not bound to it — retry to try again.`,
          () => void ensureLocalProtocolDraft({ id: universal.id, ...(universal.title ? { title: universal.title } : {}) }),
        )
        return
      }
      window.dispatchEvent(new CustomEvent('cl:records-changed'))
      setRefetchTrigger((t) => t + 1)
    },
    [runId, reportSaveFailure],
  )

  /**
   * Persist a changed plate-setting section back to the run's local-protocol
   * record and refresh the in-memory copy. Read-modify-write on the full
   * payload so concurrent edits to other fields survive. On a universal-attached
   * run with no LPR draft yet, ensure one first so the first edit persists.
   */
  const patchSetup = useCallback(async (key: 'labwares' | 'equipment' | 'materials', rows: unknown[]) => {
    if (!localProtocolId && universalProtocolId) {
      await ensureLocalProtocolDraft({ id: universalProtocolId, ...(universalProtocolTitle ? { title: universalProtocolTitle } : {}) })
    }
    if (!localProtocolId) return
    try {
      const env = await apiClient.getRecord(localProtocolId).catch(() => null)
      const payload = (env?.payload ?? env) as Record<string, unknown>
      await apiClient.updateRecord(localProtocolId, { ...payload, [key]: rows })
      setLocalSetup((prev) => (prev ? { ...prev, [key]: rows } : prev))
      // Let any TapTab form (or other record subscriber) resync the record.
      window.dispatchEvent(new CustomEvent('cl:records-changed'))
    } catch (err) {
      reportSaveFailure(
        `The plate setup change could not be saved (${String((err as Error)?.message ?? err)}). Your edit is kept on screen — retry to save it again.`,
        () => void patchSetup(key, rows),
      )
    }
  }, [localProtocolId, universalProtocolId, universalProtocolTitle, ensureLocalProtocolDraft, reportSaveFailure])

  // Reading a source is not acceptance of a local adaptation. Legacy manual
  // setup edits may request a draft explicitly; mount/restoration never do.


  /** Fetch the compiled sub-graph for a single step. */
  const fetchStepGraph = useCallback(async (stepId: string): Promise<EventGraph | null> => {
    // Return cached graph if available (from ProtocolSelectionContext)
    if (contextStepGraphs[stepId]) {
      return contextStepGraphs[stepId] as unknown as EventGraph;
    }
    try {
      // The graph route requires the UNIVERSAL protocol id (kind:'protocol').
      // stepsProtocolId is resolved in fetchSteps (an inherited universal id for
      // LPR-attached runs). Fall back to runId if no protocol id resolved yet.
      const protoId = stepsProtocolId ?? runId
      const res = await fetch(`/api/protocols/${protoId}/steps/${stepId}/graph`);
      if (!res.ok) {
        console.warn(`Failed to fetch sub-graph for step ${stepId}: ${res.status}`);
        return null;
      }
      const data = await res.json();
      const graph: EventGraph = data?.graph ?? data;
      if (graph) {
        setContextStepGraph(stepId, graph as unknown as ProtocolStepGraph);
      }
      return graph ?? null;
    } catch (err) {
      console.error(`Error fetching sub-graph for step ${stepId}:`, err);
      return null;
    }
  }, [stepsProtocolId, runId, contextStepGraphs, setContextStepGraph]);

  // Populate stepGraphs for every step once the protocol is resolved and steps
  // load, so the deck ghosts the protocol's realization events
  // (ProtocolPreviewBridge reads stepGraphs). Without this the deck stays empty
  // after attach — the step graphs were never fetched.
  useEffect(() => {
    if (!stepsProtocolId || steps.length === 0) return
    void Promise.all(steps.map((s) => fetchStepGraph(s.stepId))).catch(() => {
      // one graph failing isn't fatal — the other steps still ghost
    })
  }, [stepsProtocolId, steps, fetchStepGraph])

  /** Fetch settings for a single step. */
  const fetchStepSettings = useCallback(async (stepId: string): Promise<void> => {
    // Return early if already cached
    if (stepSettings[stepId]) {
      return;
    }
    try {
      const res = await fetch(`/api/protocols/${runId}/steps/${stepId}/settings`);
      if (!res.ok) {
        console.warn(`Failed to fetch settings for step ${stepId}: ${res.status}`);
        return;
      }
      const data = await res.json();
      const fetchedSettings: Setting[] = data?.settings ?? [];
      setStepSettings(prev => ({ ...prev, [stepId]: fetchedSettings }));
    } catch (err) {
      console.error(`Error fetching settings for step ${stepId}:`, err);
    }
  }, [runId, stepSettings]);

  /** Called when settings are saved for a step. */
  const handleSettingsSave = useCallback((stepId: string, savedSettings: Setting[]) => {
    setStepSettings(prev => ({ ...prev, [stepId]: savedSettings }));
  }, []);

  const handleToggleVisibility = useCallback(async (stepId: string) => {
    // Fetch sub-graph before toggling visibility so the canvas has events to show
    await fetchStepGraph(stepId);
    toggleStepVisibility(stepId);
    setSteps(prev => prev.map(s => s.stepId === stepId ? { ...s, visible: !s.visible } : s));
  }, [fetchStepGraph, toggleStepVisibility]);

  const handlePlayStep = useCallback((step: ProtocolStep) => {
    // Set execution step context
    setExecStep(step.stepId)
    setPendingStep(step)
    setModalOpen(true)
  }, [setExecStep])

  const handlePlayAll = useCallback(() => {
    // Start execution if not already active
    if (!execState.isActive) {
      // Server-authoritative start: the run must be in_progress server-side
      // before we enter executing mode. A controlled-use rejection leaves the
      // returned state inactive — stay in planning; the reason is in
      // execState.executionError for the UI to surface.
      void startExecution(
        { executionName: runName, operatorName, intendedUse, acknowledgements },
        runId,
        runId,
      ).then((result) => {
        if (!result.isActive) return
        setMode('executing')
        // Chain through all: open the first pending step once the server accepted.
        const firstPending = steps.find(s => !s.executionMeta?.completedAt)
        if (firstPending) handlePlayStep(firstPending)
      })
      return
    }
    // Open modal for the first pending step, then chain through all
    const firstPending = steps.find(s => !s.executionMeta?.completedAt)
    if (firstPending) {
      handlePlayStep(firstPending)
    }
  }, [execState.isActive, startExecution, runName, operatorName, intendedUse, acknowledgements, runId, steps, handlePlayStep])

  const handleToggleMode = useCallback(() => {
    if (mode === 'planning') {
      // Server-authoritative start (see handlePlayAll): only flip to
      // executing mode once the backend accepted the transition.
      void startExecution(
        { executionName: runName, operatorName, intendedUse, acknowledgements },
        runId,
        runId,
      ).then((result) => {
        if (result.isActive) setMode('executing')
      })
    } else {
      abortExecution()
      setMode('planning')
    }
  }, [mode, startExecution, runName, operatorName, intendedUse, acknowledgements, runId, abortExecution])

  /** Handle completion timestamp edit from StepChip. */
  const handleCompletionChange = useCallback((stepId: string, completedAt: string) => {
    setSteps(prev => prev.map(s =>
      s.stepId === stepId
        ? { ...s, executionMeta: { ...s.executionMeta, completedAt } as NonNullable<typeof s.executionMeta> }
        : s
    ))
  }, [])

  /**
   * Convert ProtocolStep settings into StepInfo-compatible format for
   * the StepExecutionModal.
   */
  const buildStepInfo = useCallback((step: ProtocolStep): StepInfo => {
    return {
      stepId: step.stepId,
      label: `Step ${step.ordinal}: ${step.label}`,
      settings: step.settings?.map(s => ({
        settingId: s.settingId,
        label: s.label,
        type: 'string',
        defaultValue: s.defaultValue,
        isControlled: s.isControlled ?? false,
      })) ?? [],
    }
  }, [])

  const handleModalSubmit = useCallback(async (data: {
    stepId: string
    startedAt: string
    completedAt?: string
    settings?: Record<string, any>
    deviations?: Array<{ code: string; message: string; severity: string }>
  }) => {
    try {
      // Call the step execution API
      const res = await fetch(`/api/runs/${runId}/steps/${data.stepId}/execute`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startedAt: data.startedAt,
          completedAt: data.completedAt,
          settings: data.settings,
          deviations: data.deviations,
        }),
      })

      if (!res.ok) {
        const errBody = await res.json().catch(() => null)
        throw new Error(errBody?.message ?? `API error ${res.status}`)
      }

      // Reload steps to reflect server-side updates
      setSteps(prev => prev.map(s =>
        s.stepId === data.stepId
          ? {
              ...s,
              executionMeta: {
                startedAt: data.startedAt,
                completedAt: data.completedAt,
                executedBy: s.executionMeta?.executedBy ?? operatorName,
                deviationNote: data.deviations?.map(d => d.message).join('; ') ?? s.executionMeta?.deviationNote,
              },
            }
          : s
      ))

      // Also update execution state via the API
      try {
        await updateExecutionState(runId, data.stepId, 'completed')
      } catch (apiErr) {
        // Non-fatal — step metadata is already updated locally
        console.warn('Execution state API unavailable:', apiErr)
      }

      // Advance to next step
      const completedStep = steps.find(s => s.stepId === data.stepId)
      if (completedStep) {
        const nextIdx = completedStep.ordinal
        const nextStep = steps.find(s => s.ordinal === nextIdx + 1 && !s.executionMeta?.completedAt)
        if (nextStep && mode === 'executing') {
          // Auto-advance to next step in execution mode
          setExecStep(nextStep.stepId)
          setPendingStep(nextStep)
          setModalOpen(true)
          return
        }
      }

      setModalOpen(false)
      setPendingStep(null)
    } catch (err) {
      console.error('Failed to update step execution:', err)
      // Error is surfaced via the modal's own error state
    }
  }, [runId, steps, operatorName, mode, setExecStep])

  if (noProtocol) {
    // This branch used to BE the protocol picker (search + ProtocolSelector).
    // The picker is retired (plan 2026-09-19_121028 D4): attach and change live
    // in the run workspace's left Protocol rail, which is a rail the harness
    // actually renders. Two pickers with different semantics is what made the
    // flow confusing; this tab stays a protocol RECORD editor.
    return (
      <div className="protocol-tab__no-protocol" data-testid="protocol-no-protocol">
        <p style={{ margin: 0, fontSize: 12, color: 'var(--cl-text-dim)', lineHeight: 1.5 }}>
          No protocol is attached to this run. Attach or change one from the run
          workspace&rsquo;s <strong>Protocol</strong> rail.
        </p>
        {runId ? (
          <button
            type="button"
            data-testid="protocol-open-run"
            onClick={() => navigate(`/runs/${encodeURIComponent(runId)}`)}
            style={{
              marginTop: 8,
              padding: '6px 10px',
              background: 'transparent',
              border: '1px solid var(--cl-border)',
              borderRadius: 6,
              color: 'var(--cl-text-dim)',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            Open the run workspace
          </button>
        ) : null}
      </div>
    )
  }  if (isLoading) return <LoadingState />
  if (error && steps.length === 0) return <ErrorState error={error} />
  if (steps.length === 0) return <EmptyState />

  // Source universal protocol for the one-shot thread. Prefer the run's
  // attached universal protocol (set on the happy path when a universal
  // protocol is attached), else an available protocol / project template from
  // context. The `<details>` opens by default when one exists, so the branch
  // questions auto-run before raw if/then steps.
  const oneShotSrc = (() => {
    const raw = protocolContext?.availableProtocols?.[0] ?? protocolContext?.projectTemplates?.[0] ?? null
    const payload = raw ? (raw.payload ?? raw) as Record<string, unknown> | null : null
    return {
      recordId: universalProtocolId ?? raw?.recordId as string | undefined,
      title: universalProtocolTitle ?? (
        typeof payload?.title === 'string' ? payload.title
          : typeof payload?.name === 'string' ? payload.name : undefined
      ),
    }
  })()

  // Protocols a step can realize BY REFERENCE: the localized (attachable) ones
  // from context. A step pointing here means "realized by that protocol" —
  // CellROX 'grow cells' -> Cell Culture, etc. Deduped by id across the groups.
  const localizedRefs = (() => {
    const seen = new Set<string>()
    const refs: Array<{ id: string; title: string; type: 'protocol' | 'local-protocol' }> = []
    for (const group of [protocolContext?.availableProtocols, protocolContext?.projectTemplates]) {
      for (const rec of group ?? []) {
        const payload = (rec.payload ?? rec) as Record<string, unknown> | null
        if (payload?.localizationReady !== true) continue
        const id = rec.recordId as string | undefined
        if (!id || seen.has(id)) continue
        seen.add(id)
        const kind = (rec.meta?.kind ?? payload?.kind) as string | undefined
        refs.push({
          id,
          title: typeof payload?.title === 'string' ? payload.title
            : typeof payload?.name === 'string' ? payload.name : id,
          type: kind === 'local-protocol' ? 'local-protocol' : 'protocol',
        })
      }
    }
    return refs
  })()

  return (
    <div style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px', overflowY: 'auto', height: '100%' }}>
      {/* D–E (run-10 residual): a failed save / re-point / attach is a VISIBLE
          error state with a retry — never a silent console.warn while the UI
          implies success. */}
      {saveFailure ? (
        <div role="alert" data-testid="protocol-save-failure" style={{ border: '1px solid var(--cl-danger, #c0392b)', borderRadius: 6, padding: '8px 10px', display: 'flex', gap: '8px', alignItems: 'flex-start', fontSize: 12 }}>
          <span style={{ flex: 1 }}>{saveFailure.message}</span>
          <button type="button" data-testid="protocol-save-retry" style={{ padding: '4px 10px', cursor: 'pointer' }}
            onClick={() => { const retry = saveFailure.retry; setSaveFailure(null); retry() }}>Retry</button>
          <button type="button" aria-label="Dismiss save failure" style={{ padding: '4px 8px', cursor: 'pointer' }}
            onClick={() => setSaveFailure(null)}>Dismiss</button>
        </div>
      ) : null}
      {/* WHICH protocol this is — the record's name, with its provenance (ID,
          parent artifact, created…) on hover. Leads the tab so the step list
          below is never read against the wrong protocol. */}
      {attachedProtocol ? (
        <ProtocolIdentity
          protocolId={attachedProtocol.recordId}
          fallbackTitle={attachedProtocol.title ?? null}
        />
      ) : null}
      {/* Very visible "which concept am I realizing?" indicator when a step is
          focused for investigation (focusStepId set). */}
      {(() => {
        const fstep = focusedStep
        return fstep ? (
          <StepIndicator
            stepId={fstep.stepId}
            ordinal={fstep.ordinal}
            label={fstep.label}
            onClearFocus={() => setFocusedStep(null)}
          />
        ) : null
      })()}
      {mode==='planning' && <label style={{padding:8,fontSize:12}}>Intended use{' '}
        <select value={intendedUse} onChange={e=>setIntendedUse(e.target.value)} style={{background:'var(--cl-bg)', color:'var(--cl-text)'}}>
          <option value="">Use plan or lab baseline</option>{purposes.map(p=><option key={p}>{p}</option>)}
        </select>
      </label>}
      {mode === 'planning' && confirmation?.length ? (
        <label style={{padding:8,fontSize:12}}>
          <input type="checkbox" checked={accepted} onChange={e => acknowledge(e.target.checked)} />
          I acknowledge the listed findings ({confirmation.join(', ')}). Start again to proceed.
        </label>
      ) : null}
      {/* Run metadata header */}
      <RunHeader
        runId={runId}
        stepCount={steps.length}
        mode={mode}
        onToggleMode={handleToggleMode}
        operatorName={operatorName}
        runName={runName}
        onRunNameChange={setRunName}
        onPlayAll={handlePlayAll}
        executionError={execState.executionError}
      />

      {/* Changing the protocol lives in the run workspace's left Protocol rail
          (D4) — this right-pane tab edits the ATTACHED protocol record, it does
          not pick one. */}

      {/* One-shot protocol localization (chat-first) — primary load path for a
          run attached to a UNIVERSAL protocol. Open by default (not collapsed)
          so the branch questions run and the if/then is localized before the
          user reads raw step prose. Collapsed only when no universal protocol
          is attached (a localized LPR landing doesn't re-ask). */}
      <details
        className="protocol-localization-details"
        data-testid="protocol-localization-details"
        open={Boolean(oneShotSrc.recordId)}
      >
        <summary>Localize a universal protocol in chat (one-shot)</summary>
        <ProtocolLocalizationThread
          key={`${oneShotSrc.recordId ?? 'one-shot'}:${oneShotSourceText ? 't' : 'n'}`}
          sourceProtocolId={oneShotSrc.recordId}
          sourceTitle={oneShotSrc.title}
          initialProtocolText={oneShotSourceText || (humanStepsText ?? '')}
          links={{ ...(studyId ? { studyId } : {}) }}
        />
      </details>

      {/* Plate setup (this lab) — the local protocol's declared bindings,
          above the steps, so a biologist reads what the assay needs before
          localizing a step. Edits here persist back to the LPR record. When
          the run is attached directly to a universal protocol, this is a
          read-only preview of the protocol's declared roles (no concrete
          bindings exist yet — specialize into a local protocol to set them). */}
      {localSetup ? (
        <section className="protocol-setup-sections" data-testid="protocol-setup-sections">
          <h3 className="protocol-setup-sections__title">This assay needs</h3>
          {setupIsPreview ? (
            <p className="protocol-setup-sections__hint" data-testid="protocol-setup-preview-hint">
              Starting from the universal protocol's declared roles — pick concrete labware, equipment
              and materials below (or remove what you don't use). The first edit saves an editable local
              draft for this run.
            </p>
          ) : (
            <p className="protocol-setup-sections__hint" data-testid="protocol-setup-draft-hint">
              Draft local protocol — “suggested” rows are ghosted from the universal protocol’s
              declared roles. Pick concrete labware, equipment and materials (or remove what you
              don’t use). Edits save to this run’s draft.
            </p>
          )}
          <SetupSectionWidget
            kind="labware"
            value={localSetup.labwares ?? []}
            readOnly={false}
            suggestionRows={setupSuggestionIndices(localSetup.labwares ?? [], universalRoleIds?.labwares)}
            onCommit={(rows) => void patchSetup('labwares', rows)}
          />
          <SetupSectionWidget
            kind="equipment"
            value={localSetup.equipment ?? []}
            readOnly={false}
            suggestionRows={setupSuggestionIndices(localSetup.equipment ?? [], universalRoleIds?.equipment)}
            onCommit={(rows) => void patchSetup('equipment', rows)}
          />
          <SetupSectionWidget
            kind="material"
            value={localSetup.materials ?? []}
            readOnly={false}
            suggestionRows={setupSuggestionIndices(localSetup.materials ?? [], universalRoleIds?.materials)}
            onCommit={(rows) => void patchSetup('materials', rows)}
          />
        </section>
      ) : null}

      {/* Branch picker: conditional if/then/else choices that drive the
          subset step build (F2). */}
      <BranchPicker steps={steps} />

      {/* Step chips */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {steps.map((step) => (
          <div key={step.stepId} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <StepChip
              step={step}
              isActive={activeStepId === step.stepId}
              onToggle={() => handleToggleVisibility(step.stepId)}
              onPlay={() => handlePlayStep(step)}
              stepText={(splitHumanSteps(humanStepsText ?? '')[step.ordinal] ?? step.description) ?? undefined}
              onLocalize={({ prompt }) => handleStepLocalize(step.stepId, prompt)}
              onSelect={async () => {
                const wasActive = activeStepId === step.stepId
                if (!wasActive) {
                  await fetchStepSettings(step.stepId)
                }
                setActiveStepId(wasActive ? null : step.stepId)
                setExpandedStepId(wasActive ? null : step.stepId)
                protocolSelection?.setCurrentStepId(wasActive ? null : step.stepId)
                // Load THIS step's realization so focus ghosts it on the deck.
                void fetchStepGraph(step.stepId)
                // Enter/exit investigate mode: isolate THIS step's realization
                // on the deck. null = flat ghosting (Phase 1 focus).
                protocolSelection?.setFocusedStep(
                  wasActive ? null : { stepId: step.stepId, label: step.label, ordinal: step.ordinal },
                )
              }}
              onCompletionChange={handleCompletionChange}
            />

            {/* Settings panel for the selected step — inline under that step */}
            {activeStepId === step.stepId && stepSettings[step.stepId] !== undefined && (
              <SettingsPanel
                protocolId={runId}
                stepId={step.stepId}
                settings={stepSettings[step.stepId]}
                onSave={(savedSettings) => handleSettingsSave(step.stepId, savedSettings)}
              />
            )}

            {/* Step-investigation panel — inline under the EXPANDED step. Shows the
                step CONCEPT and three realization actions (AI / hand / revise). */}
            {expandedStepId === step.stepId && (() => {
              const section = splitHumanSteps(humanStepsText ?? '')[step.ordinal]
              // Empty/whitespace section (no humanStepsText → splitHumanSteps('')
              // keys a '' at ordinal 1) falls through to the step's real description.
              const text = (section && section.trim()) ? section : (step.description ?? humanStepsText ?? undefined)
              return (
                <div ref={expandedPanelRef}>
                  <StepInvestigationPanel
                    key={`si-${step.stepId}`}
                    runId={runId}
                    step={{ stepId: step.stepId, label: step.label, ordinal: step.ordinal, description: step.description }}
                    stepText={text}
                    initialInstruction={
                      stepInitialInstruction && stepInitialInstruction.stepId === step.stepId
                        ? stepInitialInstruction.instruction
                        : undefined
                    }
                    localProtocolSetup={
                      // Concrete LPR rows only — the universal-protocol role
                      // preview is abstract (no refs), so it must not ride in
                      // the localization context as if it were a declared setup.
                      localSetup && !setupIsPreview ? localSetup : undefined
                    }
                    availableProtocolRefs={localizedRefs}
                    onCommitStepRef={(ref) => {
                      // Localize by reference: point the step's subGraphRef at
                      // an existing protocol that realizes it.
                      if (!stepsProtocolId || !step.stepId) return
                      void apiClient
                        .patchStepRef({ protocolId: stepsProtocolId, stepId: step.stepId, ref })
                        .then(() => {
                          void fetchStepGraph(step.stepId)
                          window.dispatchEvent(new CustomEvent('cl:records-changed'))
                        })
                        .catch((err) => console.error('Failed to commit step reference:', err))
                    }}
                    onFocusStep={(fstep) => setFocusedStep(fstep)}
                    onSaveRealization={(events, labwares) => {
                      // Commit the focused step's realization (concept → event-graph).
                      // Returns the promise so the panel only flips to "accepted" on
                      // durable success; on a 422 gate failure the ApiError propagates
                      // and the draft is kept (plan §6).
                      //
                      // When the run is attached to a lab-local method (LPR-*), the
                      // realization commits to the ATTACHED method: the server forks
                      // the local method through the native stageLocalMethodIntent
                      // path with a pinned binding edit (the golden-lifecycle
                      // binding mechanism), and the run re-points its attachment at
                      // the new version below. The universal parent is never
                      // patched — its frozen revision is exactly what the run's
                      // effective view pins, so a parent write could never be seen.
                      const targetProtocolId = localProtocolId ?? stepsProtocolId
                      if (!targetProtocolId || !step.stepId) return
                      const labwareList = Object.values(labwares) as Record<string, unknown>[]
                      return apiClient
                        .patchStepSubgraph({ protocolId: targetProtocolId, stepId: step.stepId, events, labwares: labwareList })
                        .then(async (r) => {
                          // Reflect the committed realization: refresh this step's graph.
                          void fetchStepGraph(step.stepId)
                          if (r.localProtocolId && localProtocolId) {
                            // Re-point the run's attachment at the forked bound version
                            // (same in-place re-point pattern as ensureLocalProtocolDraft)
                            // so the rail badges, library source and publication all
                            // resolve the bound effective view. The helper self-heals a
                            // transient head conflict — the realization's own deck/fork
                            // commits land inside the re-point window (the check-2-2
                            // race) — by re-reading the run and retrying; a persisting
                            // failure is surfaced visibly, and the banner's Retry
                            // re-issues THIS re-point, not a mere refetch.
                            const forked = { id: r.localProtocolId, ...(r.localProtocolRevisionRef ? { revisionRef: r.localProtocolRevisionRef } : {}) }
                            const repoint = async (): Promise<void> => {
                              try {
                                await repointRunAttachment(apiClient, runId, localProtocolId, forked)
                              } catch (err) {
                                // D–E (run-10 residual): the realization COMMITTED but
                                // the run's attachment pin did not move — say so
                                // visibly and offer a retry that re-issues the
                                // re-point instead of swallowing into console.warn.
                                reportSaveFailure(
                                  `The step was saved, but the run's attachment could not be re-pointed at the bound method (${String((err as Error)?.message ?? err)}). Retry to re-point the run.`,
                                  () => { void repoint() },
                                )
                              }
                            }
                            await repoint()
                          }
                          window.dispatchEvent(new CustomEvent('cl:records-changed'))
                          setRefetchTrigger((t) => t + 1)
                        })
                    }}
                  />
                </div>
              )
            })()}
          </div>
        ))}
      </div>

      {/* Step execution modal */}
      {pendingStep && (
        <StepExecutionModal
          isOpen={modalOpen}
          onClose={() => { setModalOpen(false); setPendingStep(null) }}
          onSubmit={handleModalSubmit}
          step={buildStepInfo(pendingStep)}
          {...(pendingStep.subGraph?.events?.[0] ? {
            plannedEvent: pendingStep.subGraph.events[0] as unknown as PlateEvent
          } : {})}
        />
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Public component (wrapped in ExecutionProvider)                      */
/* ------------------------------------------------------------------ */

/**
 * ProtocolTabPanel — renders inside the right pane when mode === 'protocol'.
 *
 * Fetches protocol steps for the given run and displays them as interactive
 * chips with visibility toggles, play buttons, settings display, and
 * execution metadata with editable completion timestamps.
 */
export function ProtocolTabPanel({ runId, studyId: _studyId }: ProtocolTabPanelProps) {
  const selection=useProtocolSelection()
  if(selection?.stepsPending)return <p role="status">Resolving the selected method…</p>
  if(selection?.protocol?.revisionRef||selection?.protocol?.localMethod)return <ProtocolNavPanel runId={runId??undefined} studyId={_studyId} title={selection.protocol.title} />
  // studyId kept in the props interface for backward compatibility with RightPane
  void _studyId
  return (
    <ExecutionProvider>
      <ProtocolTabPanelInner runId={runId} studyId={_studyId} />
    </ExecutionProvider>
  )
}
