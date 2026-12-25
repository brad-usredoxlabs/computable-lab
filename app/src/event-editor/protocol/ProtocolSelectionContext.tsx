/**
 * ProtocolSelectionContext — shared state between the ProtocolTabPanel
 * (right pane) and the ProtocolPreviewBridge (left pane / canvas).
 *
 * The authorized run loader publishes saved steps and a scoped inspection
 * packet. ProtocolPreviewBridge projects that packet into the editor's separate
 * inspection channel. Pending AI previews retain their own owner and controls.
 *
 * This context must live ABOVE both the right pane and the left pane
 * in the component tree, so both can access it. It's mounted inside
 * ProjectWorkspacePage's WorkspaceShellHost, wrapping the AppShell.
 */

import { createContext, useContext, useState, useCallback, useRef, useMemo, type ReactNode } from 'react'

import type {ProtocolInspection} from '../../types/protocolInspection'

/** Minimal shape of a compiled sub-graph returned by the sub-graph API. */
export interface ProtocolStepGraph {
  scopeKey?:string
  sourceId?:string
  sourceEventIds?:string[]
  revisionRef?:{id:string}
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
  procedure?: import('../../types/protocolWorkbench').ReferencedProcedure
  sections?: string[]
  stepId: string
  label: string
  ordinal: number
  /** Full human-readable step text (description) for hover tooltips. Optional —
   * absent when the source step carries no description. */
  description?: string
  /** Step kind (base ProtocolStep kinds). Published by the loaders that read
   *  the real protocol steps so the AI's attached-protocol block can cite it. */
  kind?: string
  /** The step's declared realization mode from the protocol record
   *  (e.g. 'documentation-only'). Optional — legacy records omit it and the
   *  step counts as executable. */
  realizationMode?: string
  /** True when the step pins a concrete realization (its `subGraphRef` names
   *  a saved step graph or protocol). Drives the rail's Executable
   *  (bound) / Executable (unbound) / Documentation-only status badge. */
  bound?: boolean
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
  scopeKey?:string
  runId?:string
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
  inspection:ProtocolInspection|null
  setInspection:(value:ProtocolInspection)=>void
  boundary:'before'|'after'
  setBoundary:(value:'before'|'after')=>void
  inspectionNotice:string
  setInspectionNotice:(value:string)=>void
  /** The currently selected step (for settings display, etc.). */
  activeStepId: string | null
  /** Step IDs whose events are ghosted onto the canvas. */
  visibleSteps: Set<string>
  /** Current-scope graph aliases by stepId; storage is scoped by method identity. */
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
  /** Saved-method cursor: prior steps form the before-state, and this step
   * supplies current effects. Null closes inspection without touching AI. */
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
  const [scopedGraphs,setScopedGraphs]=useState<Record<string,ProtocolStepGraph>>({})
  const [inspection,setInspectionState]=useState<ProtocolInspection|null>(null)
  const [boundary,setBoundary]=useState<'before'|'after'>('after')
  const [inspectionNotice,setInspectionNotice]=useState('')
  const [steps, setStepsState] = useState<ProtocolStepSummary[]>([])
  const [stepsPending, setStepsPending] = useState(false)
  const [resources, setResources] = useState<ProtocolResources>(NO_PROTOCOL_RESOURCES)
  const [labwareBindings, setLabwareBindings] = useState<LabwareBindingMap>(NO_LABWARE_BINDINGS)
  const [protocol, setProtocolState] = useState<ProtocolIdentityRef | null>(null)
  const identity = useRef<string | null>(null)
  const setProtocol = useCallback((next: ProtocolIdentityRef | null) => {
    const key = next ? next.scopeKey??`${next.runId??''}:${next.recordId}:${next.revisionRef?.id ?? ''}` : null
    if (identity.current !== key) {
      identity.current = key
      setStepsState([]); setScopedGraphs({});setInspectionState(null);setBoundary('after');setInspectionNotice(''); setVisibleStepsState(new Set())
      setActiveStepId(null); setCurrentStepId(null); setFocusedStep(null)
      setResources(NO_PROTOCOL_RESOURCES); setLabwareBindings(NO_LABWARE_BINDINGS)
    }
    setProtocolState(next)
  }, [])

  const setFocusedStep = useCallback((step: { stepId: string; label: string; ordinal?: number } | null) => {
    setInspectionNotice('')
    setCurrentStepId(step?.stepId??null);setActiveStepId(step?.stepId??null)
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
    const scope=graph.scopeKey??identity.current??'';if(graph.scopeKey&&scope!==identity.current)return
    setScopedGraphs(prev=>({...prev,[scope+'\0'+stepId]:graph}))
  }, [])

  const setInspection=useCallback((value:ProtocolInspection)=>{
    if(value.scopeKey!==identity.current)return
    setInspectionState(value)
    setScopedGraphs(Object.fromEntries(value.steps.filter(step=>step.graph).map(step=>[value.scopeKey+'\0'+step.stepId,step.graph!])))
  },[])
  const stepGraphs=useMemo(()=>Object.fromEntries(Object.entries(scopedGraphs).filter(([key])=>key.startsWith((identity.current??'')+'\0')).map(([key,value])=>[key.slice(key.indexOf('\0')+1),value])),[scopedGraphs,protocol])

  const setVisibleSteps = useCallback((stepIds: string[]) => {
    setVisibleStepsState(new Set(stepIds))
  }, [])

  const setSteps = useCallback((next: ProtocolStepSummary[]) => {
    setStepsState(next)
  }, [])

  return (
    <ProtocolSelectionContext.Provider
      value={{
        inspection,setInspection,boundary,setBoundary,inspectionNotice,setInspectionNotice,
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
