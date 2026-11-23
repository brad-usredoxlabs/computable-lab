import type {AgentTaskView} from '../types/agentTask'
/** Compatibility accessor. Scientific milestone rules are owned by the server. */
export function genomicsJourneyMap(view:AgentTaskView){return view.projection.journey??null}
