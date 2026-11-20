import type {ApplianceEndpoint} from '../api/aiThreadClient'

/** A reference to the existing server conversation, never its transcript. */
export interface ConversationBinding {
  endpoint: ApplianceEndpoint
  scope?: string
  threadId: string
}
