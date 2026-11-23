import {it,expect} from 'vitest'
import {genomicsJourneyMap} from './genomicsJourneyMap'
import type {AgentTaskView} from '../types/agentTask'
it('uses only the verified server projection and does not invent milestones from action history',()=>{
 const view={projection:{},state:{tasks:[]}} as unknown as AgentTaskView;expect(genomicsJourneyMap(view)).toBeNull();const journey={id:'task',definitionId:'genomics',definitionVersion:1,title:'Original question',status:'active',lanes:[]} as const;view.projection.journey={...journey,lanes:[]};expect(genomicsJourneyMap(view)).toBe(view.projection.journey)
})
