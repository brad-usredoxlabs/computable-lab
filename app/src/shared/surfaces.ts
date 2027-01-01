/**
 * Surfaces — client-side mirror of the declarative work-surface registry
 * (phase 2, Task 2.2). Mirrors server/src/surfaces/surfaces.ts.
 */
import type { SurfaceId } from './context/SurfaceContext'

export interface SurfaceSpec {
  id: SurfaceId
  aliases?: string[]
  chatNavigation?: {
    names?: string[]
    views?: Record<string, string[]>
    viewParam?: string
    eventReviewView?: string
    scopeField?: string
    commands?: string[]
    editorNames?: string[]
    localEditorNames?: string[]
    workPrefixes?: string[]
    editorWorkPrefixes?: string[]
    recordPrefix?: string
    canonical?: string
    requiresTask?: string
    binding?: 'vendor-pdf' | 'claim' | 'material' | 'equipment' | 'artifact-pdf' | 'artifact-document' | 'record'
    createKinds?: string[]
    selectionKind?: 'document'
    contextQuery?: Record<string, string>
    entryPath?: string
    query?: string
  }
  label: string
  path: string
  /**
   * `:token` in `path` → the objectType that fills it. PRESENCE makes the
   * surface deep-linkable (see surfaces/surfaceRoute.ts); a surface without
   * params is an AI-context surface reached through its collection route.
   */
  params?: Record<string, string>
  objectTypes: string[]
  selectableKinds: string[]
  aiRole?: string
  taskAdapter?: string
  navigationReview?: { returnSurface?: string; scopeField?: string }
  scopedSurface?: { scopeField: string; surface: string }
}

export interface SurfacesDocument {
  version: number
  title?: string
  description?: string
  surfaces: SurfaceSpec[]
}
