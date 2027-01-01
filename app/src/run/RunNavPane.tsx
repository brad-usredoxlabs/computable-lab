import { useAgentTask } from '../agent/AgentTaskProvider'
import { requestedStep } from './requestedStep'
import type { AssistAttachedProtocol } from '../event-editor/right-pane/ai/assistStream'
import { Link } from 'react-router-dom'
import { useProtocolSelection } from '../event-editor/protocol/ProtocolSelectionContext'
import { RunFormulation, RunProcedureDraft, useRunProcedure } from './RunProcedureDraft'
import { usePlateTools } from '../shared/shell/PlateWorkspace'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { ProtocolNavPanel } from '../event-editor/right-pane/protocol/ProtocolNavPanel'
import { SearchTabPanel } from '../event-editor/right-pane/search/SearchTabPanel'
import { DetailsTabPanel } from '../event-editor/right-pane/details/DetailsTabPanel'
import './RunNavPane.css'

export interface RunNavPaneProps {
  protocolPanel?: ReactNode
  detailsPanel?: ReactNode
  title?: string
  /** The run this harness is open on — the Protocol tab needs it to attach one. */
  runId?: string
  /** The run's study — scopes the protocol search. */
  studyId?: string
}

type NavTab = 'protocol' | 'search' | 'details'

const TABS: { mode: NavTab; label: string }[] = [
  { mode: 'protocol', label: 'Protocol' },
  { mode: 'search', label: 'Search' },
  { mode: 'details', label: 'Details' },
]

export function RunNavPane({ title, runId, studyId, protocolPanel, detailsPanel }: RunNavPaneProps) {
  const [localTab, setTab] = useState<NavTab>('protocol')
  const tools = usePlateTools()
  const draft = useRunProcedure(runId)
  const selection = useProtocolSelection()
  const state = useAgentTask()?.view?.state
  const task = state?.tasks.find(t => t.taskId === state.activeTaskId)
  const editor = task?.context?.editorContext as Record<string, unknown> | undefined
  const attached = editor?.attachedProtocol as AssistAttachedProtocol | undefined
  const working = task && runId && editor?.runId === runId && selection?.protocol && attached &&
    attached.recordId === selection.protocol.recordId && attached.revisionRef?.id === selection.protocol.revisionRef?.id &&
    attached.sha === selection.protocol.sha ? requestedStep(task,selection.steps) : undefined
  const pinned = draft.attached
  const matches =
    pinned &&
    pinned.revision &&
    pinned.id === selection?.protocol?.recordId &&
    pinned.revision === selection?.protocol?.revisionRef?.id
  const rail = protocolPanel ?? (
    <ProtocolNavPanel workingStepId={working?.stepId}
      {...(matches ? { evidence: draft.evidence } : {})}
      {...(title !== undefined ? { title } : {})}
      {...(runId !== undefined ? { runId } : {})}
      {...(studyId !== undefined ? { studyId } : {})}
    />
  )
  const tab = tools?.tab ?? localTab
  return (
    <div className="run-nav-pane" data-testid="run-nav-pane">
      <div className="run-nav-pane__tabs" role="tablist">
        {TABS.map(({ mode, label }) => (
          <button
            key={mode}
            type="button"
            role="tab"
            aria-selected={tab === mode}
            className={tab === mode ? 'run-nav-pane__tab run-nav-pane__tab--active' : 'run-nav-pane__tab'}
            data-testid={`run-nav-tab-${mode}`}
            onClick={() => (tools ? tools.open(mode) : setTab(mode))}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="run-nav-pane__body">
        {tab === 'protocol' && (
          <>
            {runId && !selection?.protocol && <RunProcedureDraft runId={runId} state={draft} />}
            <RunFormulation state={draft} />
            {draft.view && !selection?.protocol && !protocolPanel ? (
              <details className="run-procedure">
                <summary>Other protocol options</summary>
                {rail}
              </details>
            ) : (
              <>
                {rail}
                {matches && runId && (
                  <Link to={'/runs/' + encodeURIComponent(runId) + '/protocol?stage=draft'}>
                    Edit in Protocol Workbench
                  </Link>
                )}
              </>
            )}
          </>
        )}
        {tab === 'search' ? <SearchTabPanel /> : null}
        {tab === 'details' ? (detailsPanel ?? <DetailsTabPanel />) : null}
      </div>
    </div>
  )
}
