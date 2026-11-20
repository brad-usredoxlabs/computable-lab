import {expect,it,vi} from 'vitest'
import {render,screen} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {MaterialAcquisition} from './MaterialAcquisition'
import type {SlashSuggestion} from '../../shared/taptab/slashMenu/types'

const task=vi.hoisted(()=>({interaction:{conversationId:'conversation',taskId:'task',actionId:'first',workingValues:{} as Record<string,unknown>},loading:false,view:null}))
vi.mock('../../agent/AgentTaskProvider',()=>({useAgentTask:()=>task}))
vi.mock('../../agent/TaskSurfaceContext',()=>({TaskSurfaceContext:()=>null}))
vi.mock('../../shared/surfaces/registry',()=>({useSurfaceRegistry:()=>[{id:'material-acquisition',selectableKinds:['material']}]}))
vi.mock('../../shared/taptab/slashMenu/MaterialSearch',()=>({MaterialSearch:()=>null}))
it('clears the previous identity when the controller advances to another material on the same mounted page',()=>{
 const selection:SlashSuggestion={key:'material:MAT-FIRST',label:'First ingredient',badge:'Local',mention:{type:'material',entityKind:'material',id:'MAT-FIRST',label:'First ingredient'}}
 task.interaction.workingValues={selection}
 const tree=()=> <MemoryRouter initialEntries={['/ingestion/materials?agentConversation=conversation']}><MaterialAcquisition/></MemoryRouter>,rendered=render(tree())
 expect(screen.getByRole('button',{name:'Use material and return'})).toHaveProperty('disabled',false)
 task.interaction={...task.interaction,actionId:'second',workingValues:{}}
 rendered.rerender(tree())
 expect(screen.getByRole('button',{name:'Use material and return'})).toHaveProperty('disabled',true)
 expect(screen.queryByRole('heading',{name:'First ingredient'})).toBeNull()
})
