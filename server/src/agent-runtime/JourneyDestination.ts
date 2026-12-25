import type { EditorContext } from '../ai/types.js';
import { projectJourneyResume } from '../ai/ProjectJourney.js';
import { conversationProjectSource } from './ConversationProject.js';
import type { AppContext } from '../server.js';
import { object } from '../revisions/RecordRevisionService.js';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';
import { AgentRuntimeError } from './AgentTaskRuntime.js';
import type { AgentTaskState, RuntimeTask } from './types.js';

// Only the controller stamps the conversation project, outside editorContext.
// Older checkpoints have the source pin but predate the stamp. Their compiler
// still verifies the study kind, read access and source revisions.
export function projectJourneyScope(state: AgentTaskState, task: RuntimeTask) {
  const id = state.binding.scope;
  const editor = object(task.context.editorContext);
  if (!id || task.context.surface !== 'analysis' || editor.runId || editor.eventGraphId ||
      !task.chatTurn?.sources.some(source => source.recordId === id)) return;
  if (task.context.conversationProjectId === id ||
      (task.context.conversationProjectId === undefined && state.binding.endpoint === 'browser' && id.startsWith('STU-'))) return id;
  return undefined;
}

// Resolve the return independently of the active detour's route. Never bring
// prefill, bookmark or journey parameters from an unrelated page back with it.
export function journeyDestination(ctx: Pick<AppContext, 'schemaDir'>, state: AgentTaskState, task: RuntimeTask) {
  const original = String(task.context.originRoute ?? '');
  if (!task.actions.length && !task.composition) return original;
  const study = projectJourneyScope(state, task);
  const run = object(task.context.editorContext).runId;
  const nativeRun = ['run-workspace', 'event-editor'].includes(String(task.context.surface)) &&
    typeof run === 'string' && task.chatTurn?.sources.some(source => source.recordId === run);
  // Chat may have been started on a material search left open by an earlier
  // request. Once the review returns, that page has no interaction to restore.
  const materialReturn = task.context.surface === 'analysis' && typeof run === 'string' &&
    state.binding.scope === run && task.chatTurn?.sources.some(source =>
      source.recordId === run && source.placementSnapshot?.kind === 'run') &&
    task.actions.some(action => !action.parent && action.status === 'consumed' &&
      (action.adapterId === 'formulation-preparation' || action.adapterId === 'material-acquisition')) &&
    ['material-acquisition','formulation-create'].some(id =>
      loadDefaultSurfacesRegistry(ctx.schemaDir).get(id)?.path === new URL(original,'http://task.invalid').pathname);
  const id = study ?? (nativeRun || materialReturn ? run : undefined);
  if (!id) return original;
  const surface = loadDefaultSurfacesRegistry(ctx.schemaDir).get(study ? 'project' : 'run-design');
  const parameter = study ? 'studyId' : 'runId';
  if (!surface || surface.params?.[parameter] !== (study ? 'project' : 'run') ||
      !surface.path.endsWith('/:' + parameter) || surface.navigationReview)
    throw new AgentRuntimeError('The registered journey destination is unavailable. The saved task is preserved.', 503);
  const path = surface.path.replace(':' + parameter, encodeURIComponent(id));
  return new URL(original, 'http://task.invalid').pathname === path ? original : path;
}

// Invoke only inside CreationJourneyCheckpoint.run after receipt verification.
export async function markProjectReturn(
  ctx: AppContext, state: AgentTaskState, task: RuntimeTask, restored: EditorContext,
) {
  const id = projectJourneyScope(state, task);
  if (!id) return;
  const project = await conversationProjectSource(ctx, state.actor, id);
  const source = task.chatTurn?.sources.find(item => item.recordId === id);
  if (!project || !source || project.revision !== source.revision)
    throw new AgentRuntimeError('The conversation project changed. Review the saved request before resuming.', 409);
  projectJourneyResume.add(restored);
}
