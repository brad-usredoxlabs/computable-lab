/**
 * ProtocolSelectionContext — shared state between the ProtocolTabPanel
 * (right pane) and the ProtocolPreviewBridge (left pane / canvas).
 *
 * ProtocolTabPanel writes: activeStepId, visibleSteps, stepGraphs.
 * ProtocolPreviewBridge reads: visibleSteps + stepGraphs to compute
 * which events to ghost onto the deck canvas.
 *
 * This context must live ABOVE both the right pane and the left pane
 * in the component tree, so both can access it. It's mounted inside
 * ProjectWorkspacePage's WorkspaceShellHost, wrapping the AppShell.
 */

import { createContext, useContext, useState, useCallback, useRef, type ReactNode } from 'react'

/** Minimal shape of a compiled sub-graph returned by the sub-graph API. */
export interface ProtocolStepGraph {
  id: string
  name?: string
  description?: string
  stepId?: string
  phaseId?: string
  events: Array<Record<string, unknown>>
  labwares: Array<Record<string, unknown>>
}

/** Minimal step identity for the left navigation rail (concepts/steps). */
export interface ProtocolStepSummary {
  stepId: string
  label: string
  ordinal: number
  /** Full human-readable step text (description) for hover tooltips. Optional —
   * absent when the source step carries no description. */
  description?: string
  /** Step kind (base ProtocolStep kinds). Published by the loaders that read
   *  the real protocol steps so the AI's attached-protocol block can cite it. */
  kind?: string
}

/**
 * An abstract role the protocol DECLARES (labware or instrument). A run binds a
 * concrete instance to it; the rail lists them as the resources the protocol
 * needs. Read-only navigation — roles are not clicked, they are context.
 */
export interface ProtocolRoleSummary {
  roleId: string
  /** Human label from the declaration (roleId is the machine id). */
  description?: string
  /** Declared compatible labware DESIGN record ids (labware roles only). */
  expectedLabwareKinds?: string[]
  /** Declared allowable instrument DESIGN record ids (instrument roles only). */
  allowedInstrumentIds?: string[]
}

/** The protocol's declared labware / equipment roles, grouped for the rail. */
export interface ProtocolResources {
  labwares: ProtocolRoleSummary[]
  equipment: ProtocolRoleSummary[]
}

/** Shared empty value so the context never hands out a fresh object per render. */
export const NO_PROTOCOL_RESOURCES: ProtocolResources = { labwares: [], equipment: [] }

/**
 * What one run's `bindings.labware` entry binds to a declared role: the
 * CONCRETE instance (and optional geometry) ref of a
 * `planned-run.schema.yaml` / `$defs/LabwareBinding` — a
 * `core/datatypes/ref.schema.yaml` node. Read-only display: the setup wizard
 * creates bindings, the rail only shows which plate this run bound (PROTO-AI-10).
 */
export interface LabwareBindingDisplay {
  /** Concrete labware instance ref ({ id, label? } — bare id tolerated). */
  instanceRef: { id: string; label?: string }
  /** Optional physical geometry definition ref. */
  geometryRef?: { id: string; label?: string }
}

/** roleId → the concrete instance THIS run bound to it. */
export type LabwareBindingMap = Record<string, LabwareBindingDisplay>

/** Shared empty value so the context never hands out a fresh object per render. */
export const NO_LABWARE_BINDINGS: LabwareBindingMap = {}

/**
 * The protocol a run is attached to (run → plannedRunRef → protocolRef) —
 * the subject of every Protocol surface. `title` is the ref's label, used only
 * until the record itself is read (ProtocolIdentity reads the canonical name
 * from the record).
 */
export interface ProtocolIdentityRef {
  recordId: string
  title?: string
  /** The attached record's current content sha (contentSha/commitSha) — the
   *  ground-truth anchor the AI's protocol_edit proposals bind to (PROTO-AI-6).
   *  Published once the record fetch lands; absent until then. */
  sha?: string
  revisionRef?: { id: string }
  sourceContext?: {recordId:string; revisionRef?:{id:string}; text:string}
  localMethod?:import('../../types/protocolWorkbench').ProtocolMethodView['localMethod']
}

interface ProtocolSelectionState {
  /** The currently selected step (for settings display, etc.). */
  activeStepId: string | null
  /** Step IDs whose events are ghosted onto the canvas. */
  visibleSteps: Set<string>
  /** Cached sub-graphs keyed by stepId. */
  stepGraphs: Record<string, ProtocolStepGraph>
  /**
   * The "live" step in protocol-planning mode. When set (non-null), the
   * preview bridge tags events as PAST vs CURRENT so the current step is
   * highlighted and past steps render dimmed. When null (default), the flat
   * "ghost all visible steps" behavior is preserved for the Protocol tab.
   */
  currentStepId: string | null
  /** Set the current step (null to restore flat ghosting). */
  setCurrentStepId: (id: string | null) => void
  /** Set the active step (null to deselect). */
  setActiveStepId: (id: string | null) => void
  /**
   * Single-step focus for investigating a step's REALIZATION. When set, the
   * preview bridge shows ONLY this step's sub-graph events (concept→realization
   * isolation). When null, flat "ghost all visible steps" is preserved.
   */
  focusStepId: string | null
  /** The focused step's concept identity (label + order) for the indicator/banner. */
  focusedStep: { stepId: string; label: string; ordinal?: number } | null
  /** Set the focused step (null to restore flat ghosting). */
  setFocusedStep: (step: { stepId: string; label: string; ordinal?: number } | null) => void
  /** The protocol's steps as concept summaries — shared source of truth for
   *  the left navigation rail and any deck consumer that lists them. */
  steps: ProtocolStepSummary[]
  /** Set the step concept list (populated when the protocol steps first load). */
  setSteps: (steps: ProtocolStepSummary[]) => void
  /** True while the attached protocol's steps are still being fetched: the loader
   *  publishes the identity before the steps fetch lands (G3-D3), so the rail shows
   *  a pending rail, never "No protocol attached". Cleared when the steps fetch settles. */
  stepsPending: boolean
  setStepsPending: (next: boolean) => void
  /** The protocol's DECLARED labware / equipment roles — what the assay needs,
   *  shown as collapsible sections beside the steps in the rail. */
  resources: ProtocolResources
  /** Publish the declared roles (empty when the protocol declares none). */
  setResources: (resources: ProtocolResources) => void
  /** What THIS run's planned-run binds to the declared labware roles —
   *  roleId → concrete instance. Empty in protocol-only context or when the
   *  run binds nothing (read-only display, PROTO-AI-10). */
  labwareBindings: LabwareBindingMap
  /** Publish the run's roleId → bound-instance map (empty resets it). */
  setLabwareBindings: (bindings: LabwareBindingMap) => void
  /** The attached protocol (normalized from the run's chain) — one source of
   *  truth for "which protocol is this?" across the Protocol surfaces. */
  protocol: ProtocolIdentityRef | null
  /** Publish the attached protocol (null when the run has none). */
  setProtocol: (protocol: ProtocolIdentityRef | null) => void
  /** Toggle a step's canvas visibility. */
  toggleStepVisibility: (stepId: string) => void
  /** Set whether a step is visible. */
  setStepVisibility: (stepId: string, visible: boolean) => void
  /** Cache a fetched sub-graph. */
  setStepGraph: (stepId: string, graph: ProtocolStepGraph) => void
  /** Bulk-set visible steps (e.g. when steps are first loaded). */
  setVisibleSteps: (stepIds: string[]) => void
}

const ProtocolSelectionContext = createContext<ProtocolSelectionState | null>(null)

export function ProtocolSelectionProvider({ children }: { children: ReactNode }) {
  const [activeStepId, setActiveStepId] = useState<string | null>(null)
  const [currentStepId, setCurrentStepId] = useState<string | null>(null)
  const [focusStepId, setFocusStepIdState] = useState<string | null>(null)
  const [focusedStep, setFocusedStepState] = useState<{ stepId: string; label: string; ordinal?: number } | null>(null)
  const [visibleSteps, setVisibleStepsState] = useState<Set<string>>(new Set())
  const [stepGraphs, setStepGraphs] = useState<Record<string, ProtocolStepGraph>>({})
  const [steps, setStepsState] = useState<ProtocolStepSummary[]>([])
  const [stepsPending, setStepsPending] = useState(false)
  const [resources, setResources] = useState<ProtocolResources>(NO_PROTOCOL_RESOURCES)
  const [labwareBindings, setLabwareBindings] = useState<LabwareBindingMap>(NO_LABWARE_BINDINGS)
  const [protocol, setProtocolState] = useState<ProtocolIdentityRef | null>(null)
  const identity = useRef<string | null>(null)
  const setProtocol = useCallback((next: ProtocolIdentityRef | null) => {
    const key = next ? `${next.recordId}:${next.revisionRef?.id ?? ''}` : null
    if (identity.current !== key) {
      identity.current = key
      setStepsState([]); setStepGraphs({}); setVisibleStepsState(new Set())
      setActiveStepId(null); setCurrentStepId(null); setFocusedStep(null)
      setResources(NO_PROTOCOL_RESOURCES); setLabwareBindings(NO_LABWARE_BINDINGS)
    }
    setProtocolState(next)
  }, [])

  const setFocusedStep = useCallback((step: { stepId: string; label: string; ordinal?: number } | null) => {
    setFocusStepIdState(step ? step.stepId : null)
    setFocusedStepState(step)
  }, [])

  const toggleStepVisibility = useCallback((stepId: string) => {
    setVisibleStepsState((prev) => {
      const next = new Set(prev)
      if (next.has(stepId)) {
        next.delete(stepId)
      } else {
        next.add(stepId)
      }
      return next
    })
  }, [])

  const setStepVisibility = useCallback((stepId: string, visible: boolean) => {
    setVisibleStepsState((prev) => {
      const next = new Set(prev)
      if (visible) {
        next.add(stepId)
      } else {
        next.delete(stepId)
      }
      return next
    })
  }, [])

  const setStepGraph = useCallback((stepId: string, graph: ProtocolStepGraph) => {
    setStepGraphs((prev) => ({ ...prev, [stepId]: graph }))
  }, [])

  const setVisibleSteps = useCallback((stepIds: string[]) => {
    setVisibleStepsState(new Set(stepIds))
  }, [])

  const setSteps = useCallback((next: ProtocolStepSummary[]) => {
    setStepsState(next)
  }, [])

  return (
    <ProtocolSelectionContext.Provider
      value={{
        activeStepId,
        currentStepId,
        setCurrentStepId,
        visibleSteps,
        stepGraphs,
        focusStepId,
        focusedStep,
        setFocusedStep,
        setActiveStepId,
        steps,
        setSteps,
        stepsPending,
        setStepsPending,
        resources,
        setResources,
        labwareBindings,
        setLabwareBindings,
        protocol,
        setProtocol,
        toggleStepVisibility,
        setStepVisibility,
        setStepGraph,
        setVisibleSteps,
      }}
    >
      {children}
    </ProtocolSelectionContext.Provider>
  )
}

export function useProtocolSelection(): ProtocolSelectionState | null {
  return useContext(ProtocolSelectionContext)
}
