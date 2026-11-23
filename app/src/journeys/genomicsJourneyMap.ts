import type {AgentTaskView} from '../types/agentTask'
import type {JourneyMapModel,JourneyStep} from './JourneyMap'
const labels:Record<string,string>={'dna-alignment':'Selected collection and alignment','oligo-comparison':'Compare oligos','sequence-regions':'Alignment regions','primer-design':'Primer/probe assay','sequence-specificity':'Specificity findings'}
/** Across-stage navigation derives from the same durable actions. Each saved
 * destination opens its exact native receipt, independently of current work. */
export function genomicsJourneyMap(view:AgentTaskView):JourneyMapModel|null{
 const task=view.state.tasks.find(t=>t.taskId===view.projection.taskId),actions=task?.actions.filter(a=>a.adapterId&&labels[a.adapterId])
 if(!task||!actions||new Set(actions.map(a=>a.adapterId)).size<2)return null
 const steps:JourneyStep[]=[{id:'objective',label:'Original question',description:task.prompt??'Genomics journey',status:'completed'}]
 for(const a of actions){const done=a.status==='consumed'&&Boolean(a.boundResult),selection=a.continuation?.nativeSelection,url=selection&&'url' in selection?selection.url:undefined,prefix='genomics:'+a.actionId,href=done&&url?url+(url.includes('?')?'&':'?')+new URLSearchParams({agentConversation:view.state.conversationId,agentTask:task.taskId,agentInspect:a.actionId,journeyMap:task.taskId,journeyStep:prefix}):a.actionId===task.currentActionId?view.projection.route:undefined
  steps.push({id:prefix,label:labels[a.adapterId!]!+(a.input.revisesActionId?' · revision':''),description:done?'Saved native evidence at its original input revisions.':a.status==='suspended'?'Later work is retained while an earlier decision is revised.':'Review the scientific decision and explicitly save or run.',detail:a.input.revisesActionId?'Previous accepted results and manual work remain available.':'Viewing a saved milestone performs no write or computation.',status:done?'completed':a.status==='cancelled'?'cancelled':a.status==='suspended'?'waiting':a.actionId===task.currentActionId?'current':'expected',sources:Object.entries(a.boundResult?.references??{}).map(([label,ref])=>({label,recordId:ref.recordId,revision:ref.revision})),canOpen:Boolean(href),...(href?{href}:{})})
 }
 const order=['dna-alignment','oligo-comparison','sequence-regions','primer-design','sequence-specificity'],furthest=Math.max(...actions.map(a=>order.indexOf(a.adapterId!)));
 for(const adapter of order.slice(furthest+1))steps.push({id:'expected:'+adapter,label:labels[adapter]!,description:'A contextual next decision; native work starts only after an explicit choice.',status:'expected'})
 const lanes:JourneyMapModel['lanes']=[{id:'main',label:'Genomics journey',steps}]
 for(const a of actions){const children=task.actions.filter(c=>c.parent?.actionId===a.actionId);if(children.length)lanes.push({id:'children:'+a.actionId,parentStepId:'genomics:'+a.actionId,label:'Add missing oligos',steps:children.map(c=>({id:'action:'+c.actionId,label:'Add oligo',description:'The parent selection and settings are retained.',status:c.status==='consumed'?'completed':c.actionId===task.currentActionId?'current':'waiting'}))})}
 return {id:task.taskId,title:task.prompt??'Genomics journey',status:task.status==='completed'&&furthest===order.length-1?'completed':'active',currentStepId:task.currentActionId?(actions.some(a=>a.actionId===task.currentActionId)?'genomics:':'action:')+task.currentActionId:undefined,lanes}
}
