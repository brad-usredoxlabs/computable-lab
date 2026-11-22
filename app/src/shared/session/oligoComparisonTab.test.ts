import {expect,it} from 'vitest'
import {sessionFromYaml,sessionDocumentToState,sessionToYaml} from './sessionYaml'
import {stableTabId} from './tabId'
import {tabPath} from '../shell/WorkspaceTabStrip'
it('retains the exact backbone and conversation through native workspace serialization',()=>{
 const doc=sessionFromYaml('version: 1\nactiveTabId: oligo-comparison:ANR-fixed\ntabs:\n  - kind: oligo-comparison\n    alignmentRunId: ANR-fixed\n    title: Compare oligos\n    conversation: {endpoint: sequences, scope: STU-project, threadId: original-thread}\n')!
 const restored=sessionDocumentToState(doc,stableTabId)
 expect(restored.activeTabId).toBe('oligo-comparison:ANR-fixed');expect(tabPath(restored.tabs[0]!.tab)).toBe('/sequences/oligo-comparison/ANR-fixed')
 expect(sessionFromYaml(sessionToYaml(restored)).tabs[0]!.conversation).toEqual({endpoint:'sequences',scope:'STU-project',threadId:'original-thread'})
})
