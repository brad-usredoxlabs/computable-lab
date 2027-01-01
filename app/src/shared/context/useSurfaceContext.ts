/**
 * useSurfaceContext — the ONE page→AI context builder (surface-context
 * convergence). Replaces the legacy free-text AiContext: every page emits a
 * structured, serializable payload grounded in the declarative surface
 * registry (schema/registry/surfaces/surfaces.yaml via GET /api/surfaces).
 *
 * There is deliberately NO free-text `summary` field: what the AI needs is
 * structure (surface, active object, selection, surfaceData), never prose.
 */
import { useMemo } from 'react'
import type { ActiveObject, SelectionItem, SurfaceId } from './SurfaceContext'

export interface SurfaceContextPayload {
  /** Registry-declared surface id (controlled vocabulary lives in surfaces.yaml). */
  surface: SurfaceId
  /** What the surface is scoped to (the routed/active object). */
  active: ActiveObject
  /** Selected sub-objects (wells/events/records) with resolved data. */
  selection: SelectionItem[]
  /** Structured surface-specific data (projections, mentions, settings...). */
  surfaceData?: Record<string, unknown>
  /** Current editor mode (plan/biology/readouts/... where applicable). */
  editorMode?: string
}

export interface UseSurfaceContextInput {
  surface: SurfaceId
  active: ActiveObject
  selection?: SelectionItem[]
  surfaceData?: Record<string, unknown>
  editorMode?: string
}

export function useSurfaceContext(input: UseSurfaceContextInput): SurfaceContextPayload {
  const { surface, active, selection, surfaceData, editorMode } = input
  return useMemo(() => {
    // Built imperatively because exactOptionalPropertyTypes rejects a spread of
    // a possibly-undefined value into an optional property (the payload's keys
    // must be ABSENT, not present-as-undefined).
    const payload: SurfaceContextPayload = {
      surface,
      active,
      selection: selection ?? [],
    }
    if (surfaceData !== undefined) payload.surfaceData = surfaceData
    if (editorMode !== undefined) payload.editorMode = editorMode
    return payload
  }, [surface, active, selection, surfaceData, editorMode])
}
