/**
 * IngestionPage — acquisition entry points and focused material clarification
 * workflows. Hosts tabbed ingestion surfaces (Vendor PDFs, Literature) that
 * bring documents and their extracted content into the lab as first-class
 * objects, mirroring the /lab tabbed category structure.
 *
 * The Literature tab mounts the bio-source explorer (PubMed / Europe PMC /
 * UniProt / … search → "Extract Knowledge" → claim/assertion/evidence
 * preview), the same surface as /literature?view=explore. It replaces the
 * former dead "PubMed — coming soon" placeholder.
 */

import { lazy, Suspense } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '../shared/shell'
import { WorkspaceTabStrip } from '../shared/shell/WorkspaceTabStrip'
import { labwareOriginRoute } from '../agent/labwareCreation'
import { MaterialAcquisition } from '../editor/material/MaterialAcquisition'
import {useAgentTask} from '../agent/AgentTaskProvider'
import { VendorPdfWorkflowTab } from './VendorPdfWorkflowTab'
import { SequenceImport } from '../sequences/SequenceImport'
import '../sequences/SequencesPage.css'
import './IngestionPage.css'

const LiteratureExplorer = lazy(() =>
  import('../knowledge/LiteratureExplorer').then((m) => ({ default: m.LiteratureExplorer })),
)

const SequenceSearch = lazy(() =>
  import('../sequences/SequenceSearch').then((m) => ({ default: m.SequenceSearch })),
)

type IngestionTab = 'materials' | 'vendor-pdf' | 'literature' | 'sequences' | 'oligo-orders'

const TABS: { id: IngestionTab; label: string }[] = [
  { id: 'vendor-pdf', label: 'Documents' },
  { id: 'materials', label: 'Materials' },
  { id: 'literature', label: 'Literature' },
  { id: 'sequences', label: 'Sequences' },
  { id: 'oligo-orders', label: 'Primer / probe orders' },
]

export function IngestionPage() {
  const { tab: tabParam } = useParams<{ tab?: string }>()
  const navigate = useNavigate()
  const task=useAgentTask()
  const [searchParams] = useSearchParams()
  const materialDoor = searchParams.get('createdType') === 'material' || searchParams.get('surface') === 'material-acquisition'
  const active = materialDoor && (!tabParam || tabParam === 'vendor-pdf') ? 'materials' : (TABS.find((t) => t.id === tabParam) ?? TABS[0]).id
  /**
   * A journey door lands here with `?prefillName=<the person's noun>`
   * (L2-NOUN-CREATION-JOURNEY-1, D1). The candidate is read from the URL, so a
   * RELOAD of the door URL still shows it — it is the person's own words, not
   * a created object, and nothing is ingested by showing it.
   */
  const candidate = (searchParams.get('prefillName') ?? '').trim()

  if (active === 'materials') {
    const returnTo = labwareOriginRoute(searchParams.get('returnTo') ?? '')
    return <AppShell brand="Choose a material" focusMode layout="workspace"
      topbarRight={<button type="button" onClick={() => task?.view?task.defer():navigate(returnTo ?? '/ingestion')}>{task?.view||returnTo ? 'Back to conversation' : 'Back to ingestion'}</button>}
      leftPane={<MaterialAcquisition key={task?.interaction?.actionId ?? searchParams.get('pendingCheckpoint') ?? candidate} />} />
  }

  return (
    <AppShell
      brand="Ingestion"
      mainPaneDefaultSize={active === 'vendor-pdf' ? 71 : 60}
      layout="workspace"
      topbarTabs={<WorkspaceTabStrip />}
      leftPane={
        <div className="ingestion-page" data-testid="ingestion-page">
          {!(active==='vendor-pdf' && searchParams.has('document')) && <header className="ingestion-page__header">
            <h1 className="ingestion-page__title">{active === 'vendor-pdf' ? 'Add documents' : 'Ingestion'}</h1>
            <p className="ingestion-page__subtitle">
              {active === 'vendor-pdf' ? 'Upload files or search for a source. Documents are indexed in the background.' : 'Choose a source for your work. You can review it before making changes.'}
            </p>
          </header>}

          {candidate.length > 0 ? (
            <p className="ingestion-page__candidate" data-testid="ingestion-candidate">
              Candidate for creation:{' '}
              <strong className="ingestion-page__candidate-name" data-testid="ingestion-candidate-name">
                {candidate}
              </strong>
            </p>
          ) : null}

          <nav className="ingestion-page__tabs" role="navigation">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={
                  t.id === active
                    ? 'ingestion-page__tab ingestion-page__tab--active'
                    : 'ingestion-page__tab'
                }
                data-testid={`ingestion-tab-${t.id}`}
                onClick={() => navigate(`/ingestion/${t.id}?${searchParams.toString()}`)}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="ingestion-page__body" data-testid={`ingestion-body-${active}`}>
            {active === 'oligo-orders' ? <SequenceImport orderOnly /> : active === 'vendor-pdf' ? (
              <VendorPdfWorkflowTab />
            ) : active === 'sequences' ? (
              <Suspense fallback={<p className="ingestion-page__loading">Loading sequences…</p>}>
                <p><a href={`/sequences/library${searchParams.get('studyId')?`?project=${encodeURIComponent(searchParams.get('studyId')!)}`:''}`}>Open Sequence Library</a></p>
                <p><a href={`/ingestion/dna${searchParams.get('studyId')?`/${encodeURIComponent(searchParams.get('studyId')!)}`:''}`}>Ingest DNA for alignment</a></p>
                <SequenceSearch />
              </Suspense>
            ) : (
              <Suspense fallback={<p className="ingestion-page__loading">Loading literature…</p>}>
                <LiteratureExplorer />
              </Suspense>
            )}
          </div>
        </div>
      }
    />
  )
}
