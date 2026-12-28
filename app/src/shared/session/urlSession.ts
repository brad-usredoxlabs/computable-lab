/**
 * urlSession — the URL codec for the open workspace-tab strip
 * (cl:workspace-strip-binding).
 *
 * One query-param scheme for every surface:
 *   ws  — comma-separated strip of open tabs IN STRIP ORDER, each entry the
 *         STABLE id (stableTabId, slot suffix stripped)
 *   wsa — the ACTIVE tab's stable id
 *
 * It inverts sessionYaml.ts's choice deliberately: sessionYaml excludes ids and
 * re-derives them from a full document; the URL budget is far smaller, so the
 * IDS are the encoding and the tab fields are re-derived from them. Titles are
 * re-derived too — the host page's mount re-registration enriches the tab
 * exactly as a localStorage reload does today.
 *
 * Pure module: no router, no DOM beyond URLSearchParams. The provider above
 * BrowserRouter reads `window.location.search` through decodeWorkspaceParams;
 * the router-side writer (TabUrlSync) uses encodeWorkspaceParams.
 */
import type { WorkspaceTab } from '../../event-editor/workspace/types'
import { defaultRightPaneMode } from '../shell/OpenTabsContext'
import type { OpenTabState, OpenTabsState } from '../shell/OpenTabsContext'
import { stableTabId } from './tabId'

export const WS_PARAM = 'ws'
export const WSA_PARAM = 'wsa'

/** Diagnostic codes follow the ExecutorDiagnostic SCREAMING convention. */
export interface WorkspaceParamDiagnostic {
  code: 'MALFORMED_WS_PARAM'
  message: string
}

export interface DecodedWorkspace {
  state: OpenTabsState | null
  diagnostic?: WorkspaceParamDiagnostic
}

/** Kinds whose stable id carries a random slot suffix (tabId.ts slotSuffix()). */
function isSlotSuffixedKind(kind: WorkspaceTab['kind']): boolean {
  return kind === 'project-details' || kind === 'splash'
}

/**
 * Kinds the ONE-id URL scheme cannot restore, so they are UNENCODABLE: the
 * stable id does not carry every field the tab needs to be navigable.
 *
 * `execution` is the case (advc-UCX2-l2t0655 defect 4): executionTabId is
 * `execution:<eventGraphId>` (types.ts:158) and carries NO runId, while
 * WorkspaceTabStrip.tabPath maps execution → `/runs/${tab.runId}`. A decoded
 * tab with runId:'' therefore navigates to `/runs/` — the runs COLLECTION
 * route (App.tsx:152) — not the run workspace (/runs/:runId, App.tsx:202).
 * runId cannot be re-derived from the URL (no second id convention, no server
 * call in this item's scope), so the kind is dropped rather than restored as
 * a mis-navigating tab. Same class as project-details, which encodes to the
 * bare kind because it has no stable identifier at all.
 */
function isUnencodableKind(kind: WorkspaceTab['kind']): boolean {
  return kind === 'execution'
}

/** The BASE stable id of a tab: slot suffixes stripped, everything else is
 *  already value-derived by the ONE id policy (tabId.ts). */
function baseStableId(tab: WorkspaceTab): string {
  return isSlotSuffixedKind(tab.kind) ? tab.kind : stableTabId(tab)
}

/**
 * Encode the strip into a `ws=...&wsa=...` search-string fragment.
 * '' when there is nothing to encode — never an empty `ws`.
 */
export function encodeWorkspaceParams(state: OpenTabsState): string {
  const encodable = state.tabs.filter((t) => !isUnencodableKind(t.tab.kind))
  if (encodable.length === 0) return ''
  const params = new URLSearchParams()
  params.set(WS_PARAM, encodable.map((t) => baseStableId(t.tab)).join(','))
  // wsa names only an ENCODABLE tab: an unencodable-active strip writes no
  // wsa, and decode activates the first surviving tab.
  const active = encodable.find((t) => t.tab.id === state.activeTabId)
  if (active) params.set(WSA_PARAM, baseStableId(active.tab))
  return params.toString()
}

/** The collections the WorkspaceTab union declares (types.ts). */
const COLLECTIONS = ['projects', 'runs', 'claims', 'lab'] as const

/**
 * tabFromStableId — the mirror switch of stableTabId (tabId.ts), exhaustive
 * like tabPath/defaultRightPaneMode. Returns null for an id it cannot decode
 * (never throws). The round-trip pin in urlSession.test.ts is the drift gate
 * if tabId.ts or the WorkspaceTab union changes.
 */
export function tabFromStableId(id: string): WorkspaceTab | null {
  const trimmed = id.trim()
  if (!trimmed) return null
  const [head, ...rest] = trimmed.split(':')
  switch (head) {
    case 'project': {
      const studyId = rest[0]
      if (!studyId) return null
      return { id: trimmed, kind: 'project', studyId, title: studyId }
    }
    case 'project-details':
      // Slot-suffixed kind: the base id is the bare kind; a rebuilt tab gets a
      // fresh slot (tabId.ts), so decode accepts both forms.
      return { id: `project-details:${slotSuffix()}`, kind: 'project-details', title: 'Project' }
    case 'run': {
      const runId = rest[0]
      if (!runId) return null
      return { id: trimmed, kind: 'run', runId, title: runId }
    }
    case 'execution':
      // UNENCODABLE kind (see isUnencodableKind): the stable id carries no
      // runId, so a rebuilt tab would navigate to the bare `/runs/` collection
      // route instead of the run workspace. Dropped per-entry, never rebuilt.
      return null
    case 'deck': {
      const eventGraphId = rest[0]
      if (!eventGraphId) return null
      return { id: trimmed, kind: 'deck', eventGraphId, title: eventGraphId }
    }
    case 'claim': {
      const claimId = rest[0]
      if (!claimId) return null
      return { id: trimmed, kind: 'claim', claimId, title: claimId }
    }
    case 'lab': {
      const recordId = rest[0]
      if (!recordId) return null
      return { id: trimmed, kind: 'lab-entity', schemaId: '', recordId, entityType: '', title: recordId }
    }
    case 'record': {
      const recordId = rest[0]
      if (!recordId) return null
      return { id: trimmed, kind: 'record-edit', recordId, title: recordId }
    }
    case 'create': {
      const nodeType = rest[0]
      if (nodeType !== 'study' && nodeType !== 'experiment' && nodeType !== 'run') return null
      const parentId = rest[1]
      if (nodeType === 'study') {
        return { id: trimmed, kind: 'record-create', nodeType, title: 'New project' }
      }
      if (!parentId) return null
      return nodeType === 'experiment'
        ? { id: trimmed, kind: 'record-create', nodeType, studyId: parentId, title: 'New experiment' }
        : { id: trimmed, kind: 'record-create', nodeType, ...(parentId.startsWith('STU-') ? { studyId: parentId } : { experimentId: parentId }), title: 'New run' }
    }
    case 'collection': {
      const collection = rest[0]
      if (!collection || !(COLLECTIONS as readonly string[]).includes(collection)) return null
      return { id: trimmed, kind: 'collection', collection: collection as (typeof COLLECTIONS)[number], title: collection }
    }
    case 'registry':
      return { id: 'registry', kind: 'registry', title: 'Registry' }
    case 'pdf':
    case 'document': {
      const artifactId = rest[0]
      if (!artifactId) return null
      return { id: trimmed, kind: head, artifactId, title: artifactId }
    }
    case 'protocol-review': {
      const recordId = rest[0]
      if (!recordId) return null
      const runId = rest[1]
      return { id: trimmed, kind: 'protocol-review', recordId, ...(runId ? { runId } : {}), title: recordId }
    }
    case 'gc-analysis':
    case 'gc-review':
    case 'protocol-workbench': {
      const runId = rest[0]
      if (!runId) return null
      return { id: trimmed, kind: head, runId, title: `${head==='gc-review'?'GC':head==='gc-analysis'?'GC analysis':'Protocol'} · ${runId}` }
    }
    case 'paper-intake':
      // One intake surface per workspace; the stable id deliberately carries no
      // review binding (reviewId/pinnedRevision update the tab in place), so the
      // rebuilt record has no identity: PaperIntake re-stamps them from the URL
      // params on mount and a server-session adopt restores the full record.
      // Without this case the ?ws= decode dropped the paper tab entirely, which
      // stranded wsa=paper-intake and broke the reload round trip (review r3).
      return { id: trimmed, kind: 'paper-intake', title: 'Paper Intake' }
    case 'sequence-specificity': {
      const designId=rest[0]
      return designId?{id:trimmed,kind:'sequence-specificity',designId,title:'Specificity · '+designId}:null
    }
    case 'primer-design': {
      const regionSetId=rest[0]
      return regionSetId?{id:trimmed,kind:'primer-design',regionSetId,title:'Primers · '+regionSetId}:null
    }
    case 'sequence-regions': {
      const alignmentRunId = rest[0]
      return alignmentRunId ? {id: trimmed, kind: 'sequence-regions', alignmentRunId, title: `Regions · ${alignmentRunId}`} : null
    }
    case 'oligo-comparison': {
      const alignmentRunId = rest[0]
      return alignmentRunId ? {id: trimmed, kind: 'oligo-comparison', alignmentRunId, title: `Oligos · ${alignmentRunId}`} : null
    }
    case 'sequence-alignment': {
      const studyId = rest[0]
      if (!studyId) return null
      return { id: trimmed, kind: 'sequence-alignment', studyId, title: `DNA · ${studyId}` }
    }
    case 'splash':
      return { id: `splash:${slotSuffix()}`, kind: 'splash', title: 'New Tab' }
    default: {
      return null
    }
  }
}

/** A unique-ish slot suffix for the kinds tabId.ts gives random slots to. */
function slotSuffix(): string {
  return `${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`
}

/**
 * Decode a search string into an OpenTabsState.
 *
 * Per-entry errors drop THAT entry and keep the rest (never silently swallow a
 * valid entry). wsa missing from the surviving strip → activate the first
 * surviving tab + diagnostic. Zero decodable entries → state null + diagnostic.
 * Absent params → state null, NO diagnostic (the storage/default workspace
 * wins). Never throws.
 */
export function decodeWorkspaceParams(search: string): DecodedWorkspace {
  const params = new URLSearchParams(search)
  const wsRaw = params.get(WS_PARAM)
  if (wsRaw === null) return { state: null }

  const dropped: string[] = []
  const tabs: OpenTabState[] = []
  for (const raw of wsRaw.split(',')) {
    const tab = tabFromStableId(raw)
    if (tab === null) {
      if (raw.trim()) dropped.push(raw.trim())
      continue
    }
    tabs.push({
      tab,
      activeRightPaneMode: defaultRightPaneMode(tab),
      breadcrumb: [],
      contentHistory: [tab],
      contentCursor: 0,
    })
  }

  if (tabs.length === 0) {
    return {
      state: null,
      diagnostic: {
        code: 'MALFORMED_WS_PARAM',
        message: `The workspace link "${wsRaw}" carries no tab this app can open.`,
      },
    }
  }

  const wsaRaw = params.get(WSA_PARAM)
  let activeTabId = tabs[0]!.tab.id
  let activeFound = true
  if (wsaRaw !== null) {
    // Slot suffixes are re-minted on decode, so match on the BASE id.
    const match = tabs.find((t) => baseStableId(t.tab) === wsaRaw.trim())
    if (match) activeTabId = match.tab.id
    else {
      activeFound = false
      dropped.push(wsaRaw.trim() || wsaRaw)
    }
  }

  const diagnostic: WorkspaceParamDiagnostic | undefined =
    dropped.length > 0 || !activeFound
      ? {
          code: 'MALFORMED_WS_PARAM',
          message:
            `The workspace link carried ${dropped.length === 1 ? '1 entry' : `${dropped.length} entries`} this app could not open (${dropped.join(', ')}); the rest of the strip was restored.`,
        }
      : undefined

  return {
    state: {
      tabs,
      activeTabId,
      history: [activeTabId],
      historyCursor: 0,
    },
    ...(diagnostic ? { diagnostic } : {}),
  }
}
