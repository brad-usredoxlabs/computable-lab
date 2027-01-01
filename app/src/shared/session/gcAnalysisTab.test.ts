import {expect,it} from 'vitest'
import {tabPath} from '../shell/WorkspaceTabStrip'
import {stableTabId} from './tabId'
import {encodeWorkspaceParams,decodeWorkspaceParams} from './urlSession'
import type {WorkspaceTab} from '../../event-editor/workspace/types'
it('reopens a run-scoped GC analysis tab through the shared device/session URL',()=>{
 const tab:WorkspaceTab={id:'gc-analysis:RUN-one',kind:'gc-analysis',runId:'RUN-one',title:'GC sample analysis'}
 expect(tabPath(tab)).toBe('/runs/RUN-one/analysis');expect(stableTabId(tab)).toBe(tab.id)
 const params=encodeWorkspaceParams({tabs:[{tab,activeRightPaneMode:'ai',breadcrumb:[],contentHistory:[tab],contentCursor:0}],activeTabId:tab.id,history:[tab.id],historyCursor:0})
 const decoded=decodeWorkspaceParams(params);expect(decoded.state?.tabs[0]?.tab).toMatchObject({kind:'gc-analysis',runId:'RUN-one'});expect(decoded.state?.activeTabId).toBe(tab.id)
})
