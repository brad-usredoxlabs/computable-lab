import {expect,it} from 'vitest'
import {sessionFromYaml,sessionToYaml,sessionTabsToState} from './sessionYaml'
import type {OpenTabsState} from '../shell/OpenTabsContext'

it('restores the active run when its saved slot id has a navigation suffix',()=>{
 const restored=sessionTabsToState([{kind:'run',runId:'RUN-FIRST'},{kind:'run',runId:'RUN-LAST'}],'run:RUN-FIRST:fresh-slot')
 expect(restored.activeTabId).toBe('run:RUN-FIRST')
})

it('keeps the selected conversation on its tab through serialization and restoration',()=>{
 const conversation={endpoint:'event-editor' as const,scope:'EVG-1',threadId:'thread-1'}
 const tab={id:'run:RUN-1',kind:'run' as const,runId:'RUN-1',title:'Run'}
 const state={tabs:[{tab,activeRightPaneMode:'ai',breadcrumb:[],contentHistory:[tab],contentCursor:0,conversation}],activeTabId:tab.id,history:[tab.id],historyCursor:0} as OpenTabsState
 const doc=sessionFromYaml(sessionToYaml(state))
 expect(doc.tabs[0]!.conversation).toEqual(conversation)
 expect(sessionTabsToState(doc.tabs,doc.activeTabId??null).tabs[0]).toMatchObject({conversation})
})
