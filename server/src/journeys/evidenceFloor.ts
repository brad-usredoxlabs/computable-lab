import type {ReadContext} from '../readContext.js';
import type {RecordEnvelope} from '../store/types.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
import type {Evidence,FactSet,FactStep} from './types.js';
/** Re-verify every emitted evidence pin through the same read-only context the
 * fact reader used. A pin names evidence in one of two universal forms: the
 * record's current content token, or an immutable revision record of that
 * source. Either form holds when the referenced record exists, the pin still
 * matches it (token equality, or a revision record that points at this source
 * and whose snapshot still matches its own content hash), and the actor still
 * holds read access on the source. A pin that no longer holds demotes its
 * step — verified=false, freshness='unresolved', actionable attention — so a
 * projection can never claim verification the read path did not re-confirm.
 * Domain-specific checks stay in the fact readers; this floor is generic and
 * holds no policy. */
async function revisionMatches(rc: ReadContext, source: Evidence, record: RecordEnvelope): Promise<boolean> {
  if (source.revision === (token(record) ?? contentHash(record.payload))) return true;
  // Revision-record pin: the pin names an immutable revision of this source.
  // The revision never changes; what must hold is that it exists, belongs to
  // this source, and its snapshot still matches its recorded content hash.
  let revision;
  try {
    revision = await rc.store.get(source.revision!);
  } catch {
    return false;
  }
  if (!revision) return false;
  const p = object(revision.payload);
  return p.kind === 'record-revision' && p.sourceRecordId === source.recordId && contentHash(p.snapshot) === p.contentHash;
}
async function pinHolds(rc: ReadContext, actor: string, source: Evidence): Promise<boolean> {
  let record;
  try {
    record = await rc.store.get(source.recordId);
  } catch {
    return false;
  }
  if (!record) return false;
  if (source.revision !== undefined && !(await revisionMatches(rc, source, record))) return false;
  try {
    return await rc.authorizationService.canAccess(actor, 'read', record);
  } catch {
    return false;
  }
}
/** Demote every step whose emitted evidence no longer re-verifies. Mutates the
 * fact set in place and returns it; the projection downstream derives
 * completion/status from the demoted fields. */
export async function applyEvidenceFloor(rc: ReadContext, actor: string, facts: FactSet): Promise<FactSet> {
  for (const lane of facts.lanes) {
    for (const step of lane.steps) {
      if (!step.sources.length) continue;
      let broken: Evidence | undefined;
      for (const source of step.sources) {
        if (!(await pinHolds(rc, actor, source))) { broken = source; break; }
      }
      if (broken) demote(step, broken);
    }
  }
  return facts;
}
function demote(step: FactStep, broken: Evidence): void {
  step.verified = false;
  step.freshness = 'unresolved';
  step.attention = 'Evidence ' + broken.recordId + (broken.revision ? ' at revision ' + broken.revision : '') + ' could not be re-verified: the record is missing, changed, or read access was refused. Review it at its original revision before relying on this step.';
}
