import { expect, it } from 'vitest'
import { mergeSessionDocument, sessionDocumentToState, sessionToYaml, sessionFromYaml } from './sessionYaml'
import { stableTabId } from './tabId'
import { tabPath } from '../shell/WorkspaceTabStrip'

it('retains source and unrelated tabs while selecting a protocol in the existing run tab', () => {
  const current = sessionDocumentToState({ version: 1, activeTabId: 'protocol-workbench:RUN-1', tabs: [
    { kind: 'run', runId: 'RUN-1', title: 'Origin' },
    { kind: 'protocol-workbench', runId: 'RUN-1', title: 'Source' },
    { kind: 'record-edit', recordId: 'MAT-1', title: 'Material' },
  ] }, stableTabId)
  const before = JSON.stringify(current)
  const merged = mergeSessionDocument(current, { version: 1, activeTabId: 'run:RUN-1', tabs: [{ kind: 'run', runId: 'RUN-1', title: 'Origin', activeProtocolId: 'PRT-selected' }] })
  expect(merged.tabs).toHaveLength(3)
  expect(JSON.stringify(current)).toBe(before)
  const state = sessionDocumentToState(merged, stableTabId)
  expect(tabPath(state.tabs[0]!.tab)).toBe('/runs/RUN-1?protocol=PRT-selected')
  expect(sessionFromYaml(sessionToYaml(state)).tabs[0]?.activeProtocolId).toBe('PRT-selected')
  expect(state.activeTabId).toBe('run:RUN-1')
})
