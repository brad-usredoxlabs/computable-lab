import { CllAuthor } from "./cll/CllAuthor"
import { CllInspector } from "./cll/CllInspector"
import { useEffect } from "react"
import { resumeTransfers } from "./ingestion/documentTransfers"
/**
 * App.tsx — root router.
 *
 * UI Overhaul Phase 1: adds collection routes (/projects, /runs, /claims,
 * /lab), redirects / to /projects, and redirects the old run workspace URL
 * to /runs/:runId.
 *
 * Active routes:
 *   - `/projects`               — project collection grid (Phase 1 stub)
 *   - `/runs`                   — run collection (Phase 1 stub)
 *   - `/claims`                 — claim collection (Phase 1 stub)
 *   - `/lab` and `/lab/:category` — lab collection (Phase 1 stub)
 *   - `/project/:studyId`        — project workspace (existing, fully implemented)
 *   - `/project/:studyId/event-graph/:eventGraphId` — deep-link to deck
 *   - `/create/study`            — TapTab-first project creation
 *   - `/event-editor/*`          — legacy redirects
 *   - `/literature`              — compatibility links to Library and Gather
 *   - `/protocol-builder`       — deprecated (D2); redirects to /ingestion
 *   - `/settings`                — off-nav settings
 *
 * Redirects:
 *   - `/` → `/projects`
 *   - `/project/:studyId/run/:runId` → `/runs/:runId`
 */

import { Suspense, lazy } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import { ErrorBoundary } from './shell/ErrorBoundary'
import { SelectionProvider } from './shared/context/SelectionContext'
import { AppShell, ThemeProvider } from './shared/shell'
import { OpenTabsProvider } from './shared/shell/OpenTabsContext'
import { useMentionNavigation } from './shared/taptab/slashMenu'
import { Slot } from './extensions'
import { useRecordHistory } from './shared/shell/useRecordHistory'
import { SessionSyncProvider } from './shared/session/SessionSyncProvider'
import { TabUrlSync } from './shared/shell/TabUrlSync'
import { SurfaceChatSessionProvider } from './agent/SurfaceChatSession'
import { AgentTaskProvider } from './agent/AgentTaskProvider'
import { ComponentInspectionPage } from './agent/ComponentInspectionPage'
import './shared/styles/tokens.css'

const FormulationJourneyPage = lazy(async () => import('./editor/material/FormulationJourneyPage').then(m => ({default:m.FormulationJourneyPage})))
const EventEditorPage = lazy(async () => import('./event-editor/EventEditorPage').then((m) => ({ default: m.EventEditorPage })))
const ProjectWorkspacePage = lazy(async () => import('./event-editor/projects/ProjectWorkspacePage').then((m) => ({ default: m.ProjectWorkspacePage })))
const Governance = lazy(() => import('./governance/Governance'))
const SettingsRoute = lazy(async () => import('./settings/SettingsRoute').then((m) => ({ default: m.SettingsRoute })))
const LegacyModeRedirect = lazy(async () => import('./event-editor/projects/LegacyModeRedirect').then((m) => ({ default: m.LegacyModeRedirect })))
const LiteraturePage = lazy(async () => import('./literature/LiteraturePage').then((m) => ({ default: m.LiteraturePage })))
const CreateStudyPage = lazy(async () => import('./welcome/CreateStudyPage').then((m) => ({ default: m.CreateStudyPage })))
const PiAnalysisPage = lazy(() => import('./agent/AnalysisPage'))
const RunWorkspacePage = lazy(async () => import('./run/RunWorkspacePage').then((m) => ({ default: m.RunWorkspacePage })))
// Phase 1: collection view stubs
const ProjectCollectionView = lazy(async () => import('./collections/ProjectCollectionView').then((m) => ({ default: m.ProjectCollectionView })))
const RunCollectionView = lazy(async () => import('./collections/RunCollectionView').then((m) => ({ default: m.RunCollectionView })))
const ClaimCollectionView = lazy(async () => import('./collections/ClaimCollectionView').then((m) => ({ default: m.ClaimCollectionView })))
const LabCollectionView = lazy(async () => import('./collections/LabCollectionView').then((m) => ({ default: m.LabCollectionView })))
// Phase 7: Claim workspace
const ClaimWorkspace = lazy(async () => import('./claims/ClaimWorkspace').then((m) => ({ default: m.ClaimWorkspace })))
// GC-13 gate-fix (D5, gate G7): the reciprocal claim -> analysis-run
// landing surface (the run's GC evidence context; NOT the Run·Design
// plate canvas).
const GcEvidenceRunPage = lazy(async () => import('./run/gc/GcEvidenceRunPage').then((m) => ({ default: m.GcEvidenceRunPage })))
// Phase 8: Lab entity workspace
const LabEntityWorkspace = lazy(async () => import('./lab/LabEntityWorkspace').then((m) => ({ default: m.LabEntityWorkspace })))
const IngestionPage = lazy(async () => import('./ingestion/IngestionPage').then((m) => ({ default: m.IngestionPage })))
const ProtocolReviewHostPage = lazy(async () => import('./ingestion/ProtocolReviewHostPage').then((m) => ({ default: m.ProtocolReviewHostPage })))
const GcReviewPage = lazy(async () => import('./run/gc/GcReviewPage').then(m=>({default:m.GcReviewPage})))
const ProtocolWorkbenchPage = lazy(async () => import('./ingestion/ProtocolWorkbenchPage').then((m) => ({ default: m.ProtocolWorkbenchPage })))
const ProtocolHandoffPage = lazy(async () => import('./ingestion/ProtocolHandoffPage').then((m) => ({ default: m.ProtocolHandoffPage })))
const IntakeTreeListPage = lazy(async () => import('./intake/IntakeTreeListPage').then((m) => ({ default: m.IntakeTreeListPage })))
const IntakeTreeDetailPage = lazy(async () => import('./intake/IntakeTreeDetailPage').then((m) => ({ default: m.IntakeTreeDetailPage })))
const WorkspacePage = lazy(() => import('./workspace/WorkspacePage'))
const SplashRoute = lazy(async () => import('./shared/shell/SplashRoute').then((m) => ({ default: m.SplashRoute })))
const HomeRedirect = lazy(async () => import('./shared/shell/HomeRedirect').then((m) => ({ default: m.HomeRedirect })))
// Phase 2a: standalone artifact viewer routes
const ArtifactHostPage = lazy(async () => import('./shared/shell/ArtifactHostPage').then((m) => ({ default: m.ArtifactHostPage })))
const SequenceLibraryPage = lazy(async () => import('./sequences/SequenceLibraryPage').then(m => ({default:m.SequenceLibraryPage})))
const RecordHostPage = lazy(async () => import('./shared/shell/RecordHostPage').then((m) => ({ default: m.RecordHostPage })))
// QMS7-1: /registry hosted in the unified workspace shell (shell + tab strip +
// right pane around the registry list+editor).
const RegistryHostPage = lazy(async () => import('./shared/shell/RegistryHostPage').then((m) => ({ default: m.RegistryHostPage })))
// Phase 4.1: standalone deck (event-graph) route
const DeckHostPage = lazy(async () => import('./shared/shell/DeckHostPage').then((m) => ({ default: m.DeckHostPage })))
// Ingestion/extraction draft routes (VendorPdfWorkflowTab navigates to these)
const ExtractionDraftsListPage = lazy(async () => import('./extraction/ExtractionDraftsListPage').then((m) => ({ default: m.ExtractionDraftsListPage })))
const ExtractionReviewPage = lazy(async () => import('./extraction/ExtractionReviewPage').then((m) => ({ default: m.ExtractionReviewPage })))
const GraphSearchPage = lazy(async () => import('./graph-search/GraphSearchPage').then((m) => ({ default: m.GraphSearchPage })))
const SequencesPage = lazy(async () => import('./sequences/SequencesPage').then(m => ({ default: m.SequencesPage })))
const DNAAlignmentPage = lazy(async () => import('./sequences/DNAAlignmentPage').then(m => ({ default: m.DNAAlignmentPage })))
const OligoComparisonPage = lazy(async () => import('./sequences/OligoComparisonPage').then(m => ({ default: m.OligoComparisonPage })))
const SpecificityPage=lazy(async()=>import('./sequences/SpecificityPage').then(m=>({default:m.SpecificityPage})))
const PrimerDesignPage=lazy(async()=>import('./sequences/PrimerDesignPage').then(m=>({default:m.PrimerDesignPage})))
const ConservationPage = lazy(async () => import('./sequences/ConservationPage').then(m => ({ default: m.ConservationPage })))
const GatherPage = lazy(()=>import('./gather/GatherPage'))
const LibraryPage = lazy(() => import("./library/LibraryPage"))
const AnalysisPage = lazy(async () => import('./analysis/AnalysisPage').then((m) => ({ default: m.AnalysisPage })))
const ChatPage = lazy(async () => import('./chat/ChatPage').then((m) => ({ default: m.ChatPage })))
const LabMaterialNewPage = lazy(async () => import('./collections/LabMaterialNewPage').then((m) => ({ default: m.LabMaterialNewPage })))
const LabLabwareNewPage = lazy(async () => import('./collections/LabLabwareNewPage').then((m) => ({ default: m.LabLabwareNewPage })))
// u6binddoor: role binding surface — mounts RunEditorRouter on /runs/:runId/bindings
const RunEditorRouter = lazy(async () => import('./graph/RunEditorRouter').then((m) => ({ default: m.RunEditorRouter })))
const LabwareEditorRoutePage = lazy(async () => import('./graph/LabwareEditorRoutePage').then((m) => ({ default: m.LabwareEditorRoutePage })))
// QMS-5: record registry (multi-kind QMS browser). QMS7-1: the page itself is
// now imported by RegistryHostPage (the shell host), not routed directly.

function DeferredRoute({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<AppShell brand="Loading" layout="workspace" leftPane={<p role="status">Loading…</p>} />}>{children}</Suspense>
}

/** Renders nothing; wires the document-level mention-click handler. Must
 *  live inside BrowserRouter so it can call useNavigate. */
function MentionNavigator(): null {
  useMentionNavigation()
  return null
}

/** Records entity views to the recent store on route change. */
function RecordHistoryListener(): null {
  useRecordHistory()
  return null
}

function NotFoundRoute() {
  return (
    <AppShell brand="Page not found"><main style={{ padding: '2rem' }} data-testid="not-found-route">
      <h1>404</h1>
      <p>That route is not part of this appliance UI.</p>
    </main></AppShell>
  )
}

// Old bookmarks with review, editor or journey state still belong to their native host.
function IntakeEntry({literature=false}:{literature?:boolean}) {
  const {search,hash,pathname}=useLocation()
  const params=new URLSearchParams(search)
  if (pathname === '/knowledge' || (pathname === '/literature' && params.get('view') === 'drafts'))
    return <Navigate replace to={'/library' + search + hash} />
  if (literature && params.get('paper') && params.get('paperVersion') &&
      (!params.has('view') || params.get('view') === 'claims')) {
    params.set('view', 'claims')
    return <Navigate replace to={'/library?' + params + hash} />
  }
  if(literature&&pathname==='/literature'&&!search&&!hash)return <Navigate replace to="/library"/>
  if(!hash && [...params.keys()].every(k=>['q','studyId','project','questionId','purpose','batch','doc','source'].includes(k)))
    return <Navigate replace to={'/gather'+search}/>
  return <DeferredRoute>{literature?<LiteraturePage/>:<IngestionPage/>}</DeferredRoute>
}

/** Redirect /project/:studyId/run/:runId → /runs/:runId.
 *  Navigate doesn't interpolate route params, so we read them with useParams. */
function RunWorkspaceRedirect() {
  const { runId } = useParams<{ runId: string }>()
  return <Navigate to={runId ? `/runs/${runId}` : '/runs'} replace />
}

export function App() {
  useEffect(resumeTransfers, [])
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <SelectionProvider>
          <OpenTabsProvider>
            <BrowserRouter>
              <SessionSyncProvider>
              <AgentTaskProvider>
              <SurfaceChatSessionProvider>
              <MentionNavigator />
              <RecordHistoryListener />
              <TabUrlSync />
              <Routes>
              <Route path="/cll" element={<CllInspector />} />
              <Route path="/cll/author" element={<CllAuthor />} />
              <Route path="/agent/inspect/:conversationId/:taskId/:actionId" element={<ComponentInspectionPage />} />
              {/* Phase 1: `/` redirects to `/projects` (WelcomePage subsumed
                  by the ProjectCollectionView). */}
              <Route path="/" element={<DeferredRoute><HomeRedirect /></DeferredRoute>} />

              {/* Phase 1: collection views */}
              {import.meta.env.VITE_PI_WEB === '1' && <Route path="/pi-analysis/:analysisId?" element={<DeferredRoute><PiAnalysisPage /></DeferredRoute>} />}
              <Route path="/projects" element={<DeferredRoute><ProjectCollectionView /></DeferredRoute>} />
              <Route path="/lab/formulations/new" element={<DeferredRoute><FormulationJourneyPage /></DeferredRoute>} />
              <Route path="/runs" element={<DeferredRoute><RunCollectionView /></DeferredRoute>} />
              <Route path="/claims" element={<DeferredRoute><ClaimCollectionView /></DeferredRoute>} />
              <Route path="/claims/:claimId" element={<DeferredRoute><ClaimWorkspace /></DeferredRoute>} />
              <Route path="/lab" element={<DeferredRoute><LabCollectionView /></DeferredRoute>} />
              <Route path="/lab/:category" element={<DeferredRoute><LabCollectionView /></DeferredRoute>} />
              {/* Unit 1: material creation entry point */}
              <Route path="/lab/materials/new" element={<DeferredRoute><LabMaterialNewPage /></DeferredRoute>} />
              {/* L2-SPEC-SHEET-INGEST-1: labware creation entry point (spec-sheet ingest) */}
              <Route path="/lab/labware/new" element={<DeferredRoute><LabLabwareNewPage /></DeferredRoute>} />
              <Route path="/lab/:category/:entityId" element={<DeferredRoute><LabEntityWorkspace /></DeferredRoute>} />
              <Route path="/ingestion" element={<IntakeEntry />} />
              <Route path="/ingestion/vendor-pdf" element={<IntakeEntry />} />
              <Route path="/ingestion/literature" element={<IntakeEntry />} />
              <Route path="/ingestion/:tab" element={<DeferredRoute><IngestionPage /></DeferredRoute>} />
              {/* Single vendor-PDF review surface (PDF left, extracted protocol right),
                  hosted as its own TAB so it never eats the run surface. */}
              <Route path="/ingestion/vendor-pdf/:recordId" element={<DeferredRoute><ProtocolReviewHostPage /></DeferredRoute>} />

              {/* Corpus intake review: nightly crawl -> decision trees -> subgraph proposals. */}
              <Route path="/intake" element={<DeferredRoute><IntakeTreeListPage /></DeferredRoute>} />
              <Route path="/intake/:treeId" element={<DeferredRoute><IntakeTreeDetailPage /></DeferredRoute>} />

              {/* Extraction drafts — reached from ingestion "Extract Protocol" and
                  ExtractionDraftsListPage. (Legacy LiteratureBody also uses these.) */}
              <Route path="/extraction" element={<DeferredRoute><ExtractionDraftsListPage /></DeferredRoute>} />
              <Route path="/extraction/review/:recordId" element={<DeferredRoute><ExtractionReviewPage /></DeferredRoute>} />
              <Route path="/workspace" element={<DeferredRoute><WorkspacePage /></DeferredRoute>} />
              <Route path="/splash" element={<DeferredRoute><SplashRoute /></DeferredRoute>} />

              {/* Creation-entry-points spec §4.1: project creation needs a
                  home before any workspace exists. TapTab-first surface;
                  ?title= carries the picker's unmatched search query. */}
              <Route path="/create/study" element={<DeferredRoute><CreateStudyPage /></DeferredRoute>} />
              <Route path="/project/:studyId" element={<DeferredRoute><ProjectWorkspacePage /></DeferredRoute>} />
              <Route path="/project/:studyId/event-graph/:eventGraphId" element={<DeferredRoute><ProjectWorkspacePage /></DeferredRoute>} />

              {/* Phase 10: legacy /event-editor routes resolve their parent
                  study and redirect into /project/:studyId/event-graph/:id. */}
              <Route path="/event-editor" element={<DeferredRoute><EventEditorPage /></DeferredRoute>} />
              <Route path="/event-editor/fixit" element={<DeferredRoute><Slot name="event-editor.fix-it-route" /></DeferredRoute>} />
              <Route path="/event-editor/:eventGraphId" element={<DeferredRoute><EventEditorPage /></DeferredRoute>} />
              <Route path="/runs/:runId/event-editor" element={<DeferredRoute><EventEditorPage /></DeferredRoute>} />
              {/* u6binddoor: role binding surface — mounts RunEditorRouter on
                  /runs/:runId/bindings (BindingModeEditor for planned-run,
                  LabwareEventEditor as fallback). */}
              <Route path="/runs/:runId/bindings" element={<DeferredRoute><RunEditorRouter /></DeferredRoute>} />

              {/* Phase 11: legacy global endpoints redirect into the workspace's
                  mode dispatcher. Each preserves its query string so deep-links
                  to ?view=foundry / ?type=material / etc. survive. */}
              <Route path="/browser" element={<DeferredRoute><LegacyModeRedirect mode="browser" /></DeferredRoute>} />
              <Route path="/protocols" element={<DeferredRoute><LegacyModeRedirect mode="protocols" /></DeferredRoute>} />
              <Route path="/gather" element={<DeferredRoute><GatherPage /></DeferredRoute>} />
              <Route path="/knowledge" element={<IntakeEntry literature/>} />
              <Route path="/library" element={<DeferredRoute><LibraryPage /></DeferredRoute>} />
              <Route path="/literature/paper-intake" element={<IntakeEntry literature/>} />
              <Route path="/literature" element={<IntakeEntry literature/>} />
              {/* Standalone Protocol Builder page */}
              {/* D2 (protocol-worldview): authoring happens in the review tab; the
                standalone builder is retired and its links land in ingestion. */}
              <Route path="/protocol-builder" element={<Navigate to="/gather" replace />} />

              {/* Phase 1: Run workspace moved from /project/:studyId/run/:runId
                  to /runs/:runId. Old route redirects for one release cycle. */}
              <Route path="/project/:studyId/run/:runId" element={<RunWorkspaceRedirect />} />
              <Route path="/runs/:runId" element={<DeferredRoute><RunWorkspacePage /></DeferredRoute>} />
              <Route path="/runs/:runId/analysis" element={<DeferredRoute><AnalysisPage /></DeferredRoute>} />
              <Route path="/runs/:runId/gc" element={<DeferredRoute><GcReviewPage /></DeferredRoute>} />
              <Route path="/runs/:runId/protocol" element={<DeferredRoute><ProtocolWorkbenchPage /></DeferredRoute>} />
              <Route path="/runs/:runId/protocol/handoff" element={<DeferredRoute><ProtocolHandoffPage /></DeferredRoute>} />
              {/* GC-13 gate-fix (D5, gate G7): a reciprocal claim ->
                  analysis-run link lands on the GC evidence surface (the
                  run's evidence/claim back-links), never the Run·Design
                  plate canvas, which serves `run` records. */}
              <Route path="/gc-run/:runId" element={<DeferredRoute><GcEvidenceRunPage /></DeferredRoute>} />

              {/* Phase 2a: standalone artifact routes (PDF + document) */}
              <Route path="/artifact/:kind/:artifactId" element={<DeferredRoute><ArtifactHostPage /></DeferredRoute>} />

              {/* Phase 2b: record editors as their own top-level tabs */}
              <Route path="/record/:recordId" element={<DeferredRoute><RecordHostPage /></DeferredRoute>} />
              <Route path="/record/new/:nodeType/:parentId?" element={<DeferredRoute><RecordHostPage /></DeferredRoute>} />

              {/* Phase 4.1: deck (event graph) as its own top-level tab */}
              <Route path="/deck/:eventGraphId/:runId?" element={<DeferredRoute><DeckHostPage /></DeferredRoute>} />

              {/* /settings is a real page in the new UI: off-nav, reached
                  from the brand menu, but with a URL, deep linking, and
                  browser-back like every other shell page. */}
              <Route path="/find" element={<DeferredRoute><GraphSearchPage /></DeferredRoute>} />
              <Route path="/sequences" element={<DeferredRoute><SequencesPage /></DeferredRoute>} />
              <Route path="/sequences/library" element={<DeferredRoute><SequenceLibraryPage /></DeferredRoute>} />
              <Route path="/ingestion/dna" element={<DeferredRoute><DNAAlignmentPage /></DeferredRoute>} />
              <Route path="/ingestion/dna/:studyId" element={<DeferredRoute><DNAAlignmentPage /></DeferredRoute>} />
              <Route path="/sequences/oligo-comparison/:alignmentRunId" element={<DeferredRoute><OligoComparisonPage /></DeferredRoute>} />
              <Route path="/sequences/specificity/:designId" element={<DeferredRoute><SpecificityPage /></DeferredRoute>} />
              <Route path="/sequences/design/:regionSetId" element={<DeferredRoute><PrimerDesignPage /></DeferredRoute>} />
              <Route path="/sequences/regions/:alignmentRunId" element={<DeferredRoute><ConservationPage /></DeferredRoute>} />
              <Route path="/sequences/oligo-comparison/:alignmentRunId/intake" element={<DeferredRoute><OligoComparisonPage /></DeferredRoute>} />
              <Route path="/lab/sequences" element={<DeferredRoute><SequencesPage /></DeferredRoute>} />
              <Route path="/analysis" element={<DeferredRoute><AnalysisPage /></DeferredRoute>} />
              {/* Standalone ChatGPT-style chat against the local AI model. */}
              <Route path="/chat" element={<DeferredRoute><ChatPage /></DeferredRoute>} />
              {/* QMS-5: multi-kind record registry (people/equipment/training/…).
                  QMS7-1: hosted in the unified workspace shell. */}
              <Route path="/registry" element={<DeferredRoute><RegistryHostPage /></DeferredRoute>} />
              <Route path="/governance/:section?" element={<DeferredRoute><Governance /></DeferredRoute>} />
              <Route path="/my-access" element={<DeferredRoute><Governance personal /></DeferredRoute>} />
              <Route path="/settings" element={<DeferredRoute><SettingsRoute /></DeferredRoute>} />
              <Route path="/labware-editor" element={<DeferredRoute><LabwareEditorRoutePage /></DeferredRoute>} />
              {/* u1resultsroute: the editor's own mode switcher (LabwareEventEditor.tsx:6267)
                  navigates to /runs/<runId>/editor/<mode> for every mode, but no such route was
                  registered, so it fell through to the 404 catch-all. Register the ONE missing
                  route — the SAME LabwareEditorRoutePage as /labware-editor (no second routing
                  mechanism, no copy of the Attach capability) — so results/readouts/biology/...
                  are reachable. The editor reads its mode from the :mode param and ?id= from the
                  query string, which this route preserves. */}
              <Route path="/runs/:runId/editor/:mode" element={<DeferredRoute><LabwareEditorRoutePage /></DeferredRoute>} />
              {/* Phase 7: retired legacy URLs do not redirect. */}
              <Route path="*" element={<NotFoundRoute />} />
              </Routes>
              </SurfaceChatSessionProvider>
              </AgentTaskProvider>
              </SessionSyncProvider>
            </BrowserRouter>
          </OpenTabsProvider>
        </SelectionProvider>
      </ThemeProvider>
    </ErrorBoundary>
  )
}
