import type { ProtocolRoleSummary, ProtocolResources, ProtocolStepSummary } from '../../protocol/ProtocolSelectionContext'
import { isContentLocked } from '../../../shared/records/lifecycleLock'
import { getContentLockedStatesSync, isContentLockedSetResolved } from '../../../shared/records/contentLockedStatesCache'

import {createProtocolStepEditing} from '../../../../../server/src/protocol/ProtocolStepEditingCore'
const editing=createProtocolStepEditing({resolved:isContentLockedSetResolved,locked:payload=>isContentLocked(payload,getContentLockedStatesSync(String(payload.lifecycleId)))})
export const {editableProtocolSteps,insertProtocolStep,deleteProtocolStep,addLabwareRole,updateLabwareRole,deleteLabwareRole,addInstrumentRole,updateInstrumentRole,deleteInstrumentRole}=editing
type Payload = Record<string, unknown>
type Step = Record<string, unknown> & { stepId: string }

/** Read a role list (labwareRoles / instrumentRoles) into rail summaries.
 *  A declaration without a roleId is dropped — it names nothing. */
function roleSummaries(value: unknown): ProtocolRoleSummary[] {
  if (!Array.isArray(value)) return []
  return (value as Payload[]).flatMap((role) => {
    const roleId = typeof role?.roleId === 'string' ? role.roleId.trim() : ''
    if (!roleId) return []
    const description = typeof role.description === 'string' ? role.description.trim() : ''
    // Design refs ride along so the AI's attached-protocol block (PROTO-AI-6)
    // can show WHAT a role binds to, not just that it exists.
    const kinds = (v: unknown): string[] | undefined =>
      Array.isArray(v) && v.length > 0 ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : undefined
    const expectedLabwareKinds = kinds(role.expectedLabwareKinds)
    const allowedInstrumentIds = kinds(role.allowedInstrumentIds)
    return [{
      roleId,
      ...(description ? { description } : {}),
      ...(expectedLabwareKinds ? { expectedLabwareKinds } : {}),
      ...(allowedInstrumentIds ? { allowedInstrumentIds } : {}),
    }]
  })
}

/**
 * The protocol's DECLARED labware + equipment roles, for the rail's collapsible
 * resource sections. Unlike `editableProtocolSteps` this never throws: roles
 * are readable on an inherited or locked protocol too — what the assay needs is
 * exactly the context the biologist wants while realizing a step.
 */
export function protocolResourceSummaries(payload: Payload): ProtocolResources {
  const roles = (payload.roles ?? {}) as Payload
  return {
    labwares: roleSummaries(roles.labwareRoles),
    equipment: roleSummaries(roles.instrumentRoles),
  }
}

export function stepSummaries(payload: Payload): ProtocolStepSummary[] {
  return (payload.steps as Step[]).map((step, index) => ({
    stepId: step.stepId, label: String(step.label ?? ''), ordinal: Number(step.ordinal ?? index + 1),
    ...(typeof step.description === 'string' ? { description: step.description } : {}),
  }))
}
