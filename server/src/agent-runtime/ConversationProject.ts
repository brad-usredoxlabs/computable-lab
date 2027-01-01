import type { AppContext } from '../server.js';
import { object, token } from '../revisions/RecordRevisionService.js';
import { AgentRuntimeError } from './AgentTaskRuntime.js';

// Only a readable study in the conversation binding grants project planning.
// The page may supply observations. It never grants project authority.
export async function conversationProjectSource(
  ctx: Pick<AppContext, 'store' | 'authorizationService'>,
  actor: string,
  scope?: string,
) {
  if (!scope || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(scope)) return;
  const study = await ctx.store.get(scope);
  if (!study || object(study.payload).kind !== 'study') return;
  if (!await ctx.authorizationService.canAccess(actor, 'read', study))
    throw new AgentRuntimeError('Project access denied.', 403);
  const revision = token(study);
  if (!revision) throw new AgentRuntimeError('The project revision is unavailable.', 409);
  return { recordId: study.recordId, revision };
}
