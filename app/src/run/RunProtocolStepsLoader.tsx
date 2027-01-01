import { sourceSections } from '../event-editor/protocol/stepPlan'
/**
 * RunProtocolStepsLoader — eagerly publish a run's protocol step CONCEPTS to
 * the shared ProtocolSelectionContext so the left navigation rail is usable
 * the moment a run loads, without depending on the Protocol tab being open.
 *
 * This is the harness's "extract navigation from ProtocolTabPanel" piece
 * (plan §9): the run → plannedRunRef → protocolRef → steps resolution that
 * ProtocolTabPanel does lazily, hoisted so the nav rail shares one source of
 * truth. ProtocolTabPanel may still re-fetch for its own detail needs; this
 * loader only guarantees the CONCEPT list (stepId/label/ordinal) is present.
 */

import { useEffect, useState } from 'react'
import { protocolRefsOf as readRunProtocolRefs } from './runProtocolRefs'
import { apiClient } from '../shared/api/client'
import { useProtocolSelection } from '../event-editor/protocol/ProtocolSelectionContext'
import type { LabwareBindingMap, ProtocolStepSummary } from '../event-editor/protocol/ProtocolSelectionContext'
import { pinsRealization, protocolResourceSummaries, realizationModeOf } from '../event-editor/right-pane/protocol/protocolStepEditing'

export interface RunProtocolStepsLoaderProps {
  runId: string
  activeProtocolId?: string
}

/** The run's attached protocol: what to name/identify it by, and where its steps live. */
interface ResolvedRunProtocol {
  /** The ATTACHED protocol (LPR when the run is specialized). */
  attachedId: string
  /** Protocol record the STEPS are read from (the inherited universal for an LPR). */
  stepsId: string
  /** Ref label from the PLR — the display fallback until the record lands. */
  label: string | null
  /** Current content sha of the ATTACHED record (protocol_edit staleness anchor). */
  sha?: string
  /** roleId → concrete bound instance from the PLR's `bindings.labware`
   *  (read-only display, PROTO-AI-10). Empty when the run binds nothing. */
  labwareBindings: LabwareBindingMap
  pinned?: boolean
  local?: boolean
}

/** The rail's step-status inputs: the step's declared realization mode and
 *  whether it pins a concrete realization. Both come straight from the step
 *  record via the shared readers — no inference, no second source of truth. */
function executionFields(step: Record<string, unknown>): Pick<ProtocolStepSummary, 'realizationMode' | 'bound'> {
  const mode = realizationModeOf(step)
  return {
    ...(mode ? { realizationMode: mode } : {}),
    bound: pinsRealization(step.subGraphRef),
  }
}

/** Read a `core/datatypes/ref.schema.yaml` node (or bare id string) into a
 *  minimal `{ id, label? }` — null when it names no concrete instance. */
function refIdentity(value: unknown): { id: string; label?: string } | null {
  if (typeof value === 'string') {
    const id = value.trim()
    return id ? { id } : null
  }
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id.trim()) return null
  const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim() : undefined
  return label ? { id: r.id.trim(), label } : { id: r.id.trim() }
}

/**
 * Join the planned-run's `bindings.labware` ($defs/LabwareBinding) into a
 * roleId → { instanceRef, geometryRef? } map. Zero guessing: an entry without
 * a `labwareInstanceRef` binds no concrete instance and publishes nothing;
 * two roles bound to different instances of the same design stay distinct.
 */
function labwareBindingsFromPayload(pp: Record<string, unknown>): LabwareBindingMap {
  const bindings = (pp.bindings as Record<string, unknown> | undefined)?.labware
  if (!Array.isArray(bindings)) return {}
  const map: LabwareBindingMap = {}
  for (const entry of bindings as Array<Record<string, unknown> | null>) {
    if (!entry || typeof entry !== 'object') continue
    const roleId = typeof entry.roleId === 'string' ? entry.roleId.trim() : ''
    if (!roleId) continue
    const instanceRef = refIdentity(entry.labwareInstanceRef)
    if (!instanceRef) continue
    const geometryRef = refIdentity(entry.labwareGeometryRef)
    map[roleId] = geometryRef ? { instanceRef, geometryRef } : { instanceRef }
  }
  return map
}

/** Resolve run → plannedRunRef (PLR) → protocolRef → protocol record. */
async function resolveRunProtocol(runId: string): Promise<ResolvedRunProtocol | null> {
  try {
    // Both the run envelope and the PLR are tree-store records: /api/records/:id 404s
    // for them, only /ui/record/:id serves them (advc-c1 D2 — the read threw before
    // the PLR arm ran, so the role surface never mounted).
    const runResp = await apiClient.getRecordWithUI(runId)
    const rp = (runResp.record?.payload ?? null) as Record<string, unknown> | null
    const plr = rp?.plannedRunRef as { id?: string } | undefined
    const direct=readRunProtocolRefs(rp)[0]
    const plrResp = !direct && typeof plr?.id==='string' ? await apiClient.getRecordWithUI(plr.id) : null
    const pp = (plrResp?.record?.payload ?? rp ?? null) as Record<string, unknown> | null
    // The PLR payload is in hand exactly here — its `bindings.labware` say
    // WHICH concrete plate this run bound to each declared role (PROTO-AI-10).
    const labwareBindings = pp ? labwareBindingsFromPayload(pp) : {}
    // A specialized run's PLR names the LOCAL protocol it was specialized into under
    // `localProtocolRef`; `protocolRef`/`sourceRef` are the universal arms.
    const rawRefs = [...(Array.isArray(rp?.localProtocolRefs) ? rp.localProtocolRefs : []), rp?.localProtocolRef, rp?.protocolRef, rp?.sourceRef]
    const directRef = direct ? rawRefs.find(value => refIdentity(value)?.id === direct.id) : undefined
    const protoRef = (directRef ?? direct ?? pp?.protocolRef ?? pp?.localProtocolRef ?? pp?.sourceRef) as
      { id?: string; kind?: string; label?: string; type?: string; revisionRef?: unknown } | undefined
    if (typeof protoRef?.id !== 'string') return null
    const attachedId = protoRef.id
    const label = typeof protoRef.label === 'string' ? protoRef.label : null
    if (protoRef.revisionRef !== undefined) return { attachedId, stepsId: attachedId, label, labwareBindings, pinned: true }
    // Discriminate a local protocol: the key is `localProtocolRef`, or
    // the ref carries `type:'local-protocol'` (served shape has
    // `kind:'record'` as envelope tag — never use kind for this).
    // Keep `kind === 'local-protocol'` for legacy fixtures.
    const isLocal = pp?.localProtocolRef === protoRef
      || protoRef.type === 'local-protocol'
      || protoRef.kind === 'local-protocol'
    return {attachedId,stepsId:attachedId,label,labwareBindings,...(isLocal?{local:true}:{})}
  } catch {
    return null
  }
}

export function RunProtocolStepsLoader({ runId, activeProtocolId }: RunProtocolStepsLoaderProps) {
  const sel = useProtocolSelection()
  // Bumped when a protocol is attached to this run (ProtocolSelector dispatches
  // 'cl:records-changed'), so the rail refills instead of staying empty.
  const [refreshKey, setRefreshKey] = useState(0)
  const [selectionError, setSelectionError] = useState<string | null>(null)

  useEffect(() => {
    const onRecordsChanged = () => setRefreshKey((n) => n + 1)
    const onMethodSaved=(event:Event)=>{if((event as CustomEvent).detail?.runId===runId)onRecordsChanged()}
    window.addEventListener('cl:records-changed', onRecordsChanged)
    window.addEventListener('cl:protocol-method-saved', onMethodSaved)
    return () => {window.removeEventListener('cl:records-changed', onRecordsChanged);window.removeEventListener('cl:protocol-method-saved', onMethodSaved)}
  }, [runId])

  useEffect(() => {
    let cancelled = false
    const doLoad = async () => {
      // Publish the pending flag BEFORE the first await (d1railpending2): until
      // resolveRunProtocol returns, the run's protocol identity is unknown — the
      // rail must read "resolving", never the live "No protocol attached /
      // Attach to run" door that could replace a protocol still resolving (D-1).
      sel?.setStepsPending(true)
      setSelectionError(null)
      const resolved = activeProtocolId ? null : await resolveRunProtocol(runId)
      if (cancelled) return
      const selectedProtocolId = activeProtocolId ?? (resolved?.pinned||resolved?.local ? resolved.attachedId : undefined)
      // Publish one protocol view into the shared selection context.
      const publishView = async (protocolId: string): Promise<boolean> => {
        sel?.setProtocol(null)
        try {
          const view = await apiClient.getRunProtocolView(runId, protocolId)
          if (cancelled) return true
          const payload = view.protocol.payload
          const sha = view.readOnly ? undefined : view.protocol.meta?.contentSha ?? view.protocol.meta?.commitSha
          sel?.setProtocol({ ...(view.inspection?{scopeKey:view.inspection.scopeKey,runId}:{}),recordId: view.protocolId, title: String(payload.title ?? protocolId), ...(view.revisionRef ? { revisionRef: view.revisionRef } : {}), ...(view.sourceContext ? {sourceContext:view.sourceContext}:{}), ...(view.localMethod?{localMethod:view.localMethod}:{}), ...(sha ? { sha } : {}) })
          sel?.setLabwareBindings(labwareBindingsFromPayload({ bindings: view.bindings }))
          sel?.setResources(protocolResourceSummaries(payload))
          const steps = (Array.isArray(payload.steps) ? payload.steps : []) as Array<Record<string, unknown>>
          const summaries = steps.map((step, i) => ({ ...sourceSections(step), procedure:view.procedures?.find(child=>child.parentStepId===step.stepId), stepId: String(step.stepId), label: String(step.label ?? step.stepId), ordinal: typeof step.ordinal === 'number' ? step.ordinal : i + 1,
            ...(typeof step.description === 'string' ? { description: step.description } : {}), ...(typeof step.kind === 'string' ? { kind: step.kind } : {}), ...executionFields(step) }))
          sel?.setSteps(summaries); sel?.setVisibleSteps(summaries.map(step => step.stepId))
          if(view.inspection)sel?.setInspection(view.inspection)
          return true
        } catch (reason) { if (!cancelled) setSelectionError(reason instanceof Error ? reason.message : 'Selected protocol is unavailable'); return false }
      }
      if (selectedProtocolId) {
        const ok = await publishView(selectedProtocolId)
        // F3/run-31 regression: a stale cross-run selection (URL ?protocol= or a
        // tab carried over from another run) is NOT attached to this run — the
        // probe 409s PROTOCOL_VIEW_UNAVAILABLE. Instead of re-probing the stale
        // id on every refresh, resolve the run's ACTUAL attachment once and show
        // it, with a visible note naming what happened.
        if (!ok && activeProtocolId) {
          const actual = await resolveRunProtocol(runId)
          if (!cancelled && actual && (actual.pinned || actual.local) && actual.attachedId !== activeProtocolId) {
            const recovered = await publishView(actual.attachedId)
            if (!cancelled && recovered) setSelectionError('The previously selected method is not attached to this run — showing the method this run is actually attached to.')
          }
        }
        if (!cancelled) sel?.setStepsPending(false)
        return
      }
      const stepsId = resolved?.stepsId ?? runId
      if (cancelled) return
      // Publish WHICH protocol this run executes (the nav rail names it on
      // hover with the record's provenance) before the step fetch, so the rail
      // has an identity even if the steps call is slow or fails.
      sel?.setProtocol(
        resolved
          ? {
              recordId: resolved.attachedId,
              ...(resolved.label ? { title: resolved.label } : {}),
              ...(resolved.sha ? { sha: resolved.sha } : {}),
            }
          : null,
      )
      // Publish WHICH concrete instances this run bound (roleId → instance,
      // read-only) exactly when the run re-resolves — an empty map resets
      // stale labels on every runId/protocol switch, regardless of whether
      // the step/resource fetches below succeed (PROTO-AI-10).
      sel?.setLabwareBindings(resolved?.labwareBindings ?? {})
      try {
        // What the assay NEEDS (declared labware / equipment roles) comes from
        // the protocol record, not the steps endpoint — publish it alongside the
        // steps so the rail's resource sections are filled on load too.
        void (async () => {
          try {
            // The steps record is a tree-store record too — same /ui/record arm.
            const env = await apiClient.getRecordWithUI(stepsId)
            if (cancelled) return
            const payload = (env.record?.payload ?? {}) as Record<string, unknown>
            sel?.setResources(protocolResourceSummaries(payload))
            // The attached record's content sha rides in the identity once the
            // record lands (protocol_edit staleness anchor, PROTO-AI-6). Only
            // when the STEPS record IS the attached record (universal attach);
            // the LPR branch captured its own sha in resolveRunProtocol.
            const meta = env.record?.meta as { contentSha?: string; commitSha?: string } | undefined
            const sha = resolved && stepsId === resolved.attachedId
              ? meta?.contentSha ?? meta?.commitSha
              : undefined
            if (resolved && sha) {
              sel?.setProtocol({
                recordId: resolved.attachedId,
                ...(resolved.label ? { title: resolved.label } : {}),
                sha,
              })
            }
          } catch {
            // best-effort: the rail simply shows no resource sections
          }
        })()

        // A run whose protocol attachment did not resolve has no steps record:
        // /protocols/<runId>/steps would answer 400 NOT_A_PROTOCOL and log a
        // console resource error for a request that can never succeed. The
        // ProtocolTabPanel covers the no-attachment case.
        if (!resolved) return
        const res = await fetch(`/api/protocols/${encodeURIComponent(stepsId)}/steps`)
        if (!res.ok) return
        const data = await res.json() as Record<string, unknown>
        if (cancelled) return
        const raw = (data.steps ?? data ?? []) as Array<Record<string, unknown>>
        const steps: ProtocolStepSummary[] = raw
          .map((s, i) => ({
            stepId: (s.stepId as string) ?? `step-${i}`,
            label: (s.label as string) ?? (s.description as string) ?? `Step ${(s.ordinal as number) ?? i + 1}`,
            ordinal: (s.ordinal as number) ?? i + 1,
            ...(typeof s.description === 'string' && (s.description as string).trim()
              ? { description: s.description as string }
              : {}),
            ...(typeof s.kind === 'string' && s.kind ? { kind: s.kind } : {}),
            ...executionFields(s),
          }))
          .filter((s) => s)
        // Publish non-empty steps idempotently. We NEVER clear the shared
        // list here, so a racing ProtocolTabPanel that drops it can't blank
        // the rail — this loader is the nav's source of truth on load.
        if (steps.length > 0) {
          sel?.setSteps(steps)
          sel?.setVisibleSteps(steps.map((s) => s.stepId))
        }
      } catch {
        // loader is best-effort — ProtocolTabPanel covers fallbacks
      } finally {
        // Settle on success, !res.ok, and throw — a superseded load must not clear a newer load's flag.
        if (!cancelled) sel?.setStepsPending(false)
      }
    }
    void doLoad()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, activeProtocolId, refreshKey])

  return selectionError ? <p role="alert">{selectionError}</p> : null
}
