/** Own the universal chat and its single governed compile/review/accept flow.
 * The routed app keeps this runtime above Routes for the active thread binding;
 * standalone fixtures can own a local runtime through useSurfaceChat. */
import { useAiChat, type UseAiChatOptions, type UseAiChatReturn, type AiProposalDraft } from '../shared/hooks/useAiChat'
import { useRegisterAiChat } from '../shared/context/AiPanelContext'
import {useAgentTask} from './AgentTaskProvider'
import {
  useWorkstateProposalFlow,
  type WorkstateProposalFlow,
} from '../shared/ai/useWorkstateProposalFlow'

export type { AiProposalDraft }

export interface SurfaceChat {
  task?: ReturnType<typeof useAgentTask>
  chat: UseAiChatReturn
  flow: WorkstateProposalFlow
}

export function useOwnedSurfaceChat(options: UseAiChatOptions): SurfaceChat {
  const task=useAgentTask()
  const flow = useWorkstateProposalFlow({...(task?{taskOwner:task.owner}:{}),onNativeRejected:result=>{if(result.agentTaskView)task?.observe(result.agentTaskView)},onInvocationAccepted:result=>{
    window.dispatchEvent(new CustomEvent('cl:records-changed'))
    if(result.runExecutionSaved)window.dispatchEvent(new CustomEvent('cl:run-execution-saved',{detail:result}))
    if(result.protocolMethodSaved)window.dispatchEvent(new CustomEvent('cl:protocol-method-saved',{detail:result}))
    if(result.agentTaskView&&task){task.observe(result.agentTaskView);return true}
    return result.operation==='edit-record-fields'||result.protocolMethodSaved===true||result.runExecutionSaved===true
  }})

  const chat = useAiChat({
    ...options,
    onRunExecutionProposal:options.onRunExecutionProposal??(intent=>flow.proposeWorkstate('run-execution',intent)),
    onProtocolMethodProposal:options.onProtocolMethodProposal??(intent=>flow.proposeWorkstate(intent.operation==='publish-method'?'protocol-publication':'protocol-instantiation',intent)),
    // QMS7-7: one adapter constant per intent; the flow body is shared.
    onWorkstateProposal: options.onWorkstateProposal ?? ((intent) => void flow.proposeWorkstate('workstate', intent)),
    onAnalysisProposal: options.onAnalysisProposal ?? ((intent) => void flow.proposeWorkstate('analysis', intent)),
    onRecordDraftProposal: options.onRecordDraftProposal ?? ((intent,sourceTarget) => {
      const target=options.aiContext.surfaceContext.recordDraftTarget as {recordId:string;expectedSha?:string}|undefined
      void flow.proposeWorkstate('record-drafting',intent,intent.operation==='edit-record-fields'?(sourceTarget??target):undefined)
    }),
    // MATRES-CHAIN (OQ-3(a) ratified): the execute-chain INTENT rides the SAME
    // flow on the universal seam — one adapter constant ('chain', declared
    // data at config/drafting/adapters.yaml), the record-drafting line shape
    // copied verbatim; the flow body is shared machinery, not a fork.
    // Precedent: AiTabPanel's routed-surface wiring (AiTabPanel.tsx:931-933).
    onChainProposal: options.onChainProposal ?? ((intent) => void flow.proposeWorkstate('chain', intent)),
    // PB-CH-8: an agent_action frame is tier-1 — narrow + execute, never guess.
    onAgentAction: options.onAgentAction ?? ((action) => flow.handleAgentAction(action)),
  })

  useRegisterAiChat(chat, flow)

  return { chat, flow, task }
}
