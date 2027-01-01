import type {useProtocolSelection} from './ProtocolSelectionContext'
import type {AssistAttachedProtocol} from '../right-pane/ai/assistStream'

/** Project the same verified selection the native protocol rail displays. */
export function protocolChatContext(selection:ReturnType<typeof useProtocolSelection>):AssistAttachedProtocol|null {
  if (!selection?.protocol || selection.stepsPending) return null
  const {recordId,sha,revisionRef,sourceContext}=selection.protocol
  return {recordId,...(sha?{sha}:{}),...(revisionRef?{revisionRef,readOnly:true}:{}),...(sourceContext?{sourceContext}:{}),
    steps:selection.steps,labwareRoles:selection.resources.labwares,instrumentRoles:selection.resources.equipment}
}
