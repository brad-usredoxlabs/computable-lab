/**
 * EmpiricalCompetency — Cross-record validation for evidence-backed training records.
 *
 * When a training-record claims qualificationBasis of observed-execution or
 * method-validation, its evidenceRefs MUST point to evidence records (EVD-*)
 * that exist, are kind: evidence, and carry assessment: 'supports'.
 *
 * This cross-record check cannot live in per-record lint YAML (the DSL has no
 * store access); it requires programmatic verification.
 */

import type { RecordStore } from '../store/types.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';

export interface EmpiricalCompetencyError {
  code: 'EVIDENCE_REQUIRED' | 'EVIDENCE_NOT_SUPPORTING';
  message: string;
  evidenceRef?: string;
}

/** Minimal subject shape the check needs: a record id + payload. */
export interface EmpiricalCompetencySubject {
  recordId: string;
  payload: Record<string, unknown>;
}

/**
 * Validates that a training-record's evidence refs are present and supporting.
 *
 * Rules:
 * - If qualificationBasis is 'observed-execution' or 'method-validation',
 *   evidenceRefs MUST contain at least one entry.
 * - Each evidence ref MUST resolve to an existing record of kind: 'evidence'.
 * - Each evidence record MUST carry payload.assessment === 'supports'.
 * - Records with refutes/inconclusive/missing assessments are rejected.
 *
 * @param envelope The training-record envelope to validate.
 * @param store The record store to resolve evidence references.
 * @returns null if valid, or an error object describing the first failure.
 */
export async function validateEmpiricalCompetency(
  subject: EmpiricalCompetencySubject,
  store: Pick<RecordStore, 'get'>,
): Promise<EmpiricalCompetencyError | null> {
  const { recordId, payload } = subject;

  // Only apply to training-record kind.
  if (payload.kind !== 'training-record') {
    return null;
  }

  const qualificationBasis = payload.qualificationBasis as string | undefined;

  // If not method-validation or observed-execution, no evidence requirement.
  if (qualificationBasis !== 'observed-execution' && qualificationBasis !== 'method-validation') {
    return null;
  }

  // Evidence refs are required for these qualification bases.
  const evidenceRefs = payload.evidenceRefs as Array<{ id: string }> | undefined;
  if (!evidenceRefs || evidenceRefs.length === 0) {
    return {
      code: 'EVIDENCE_REQUIRED',
      message: `Training record ${recordId} claims qualificationBasis '${qualificationBasis}' but has no evidence refs.`,
    };
  }

  // Verify each evidence ref exists and supports the claim.
  for (const ref of evidenceRefs) {
    let evidenceRecord: RecordEnvelope | null = null;

    try {
      evidenceRecord = await store.get(ref.id);
    } catch {
      // Store.get may throw if not found; treat as missing.
      return {
        code: 'EVIDENCE_NOT_SUPPORTING',
        message: `Evidence record ${ref.id} referenced by training record ${recordId} does not exist.`,
        evidenceRef: ref.id,
      };
    }

    if (!evidenceRecord) {
      return {
        code: 'EVIDENCE_NOT_SUPPORTING',
        message: `Evidence record ${ref.id} referenced by training record ${recordId} does not exist.`,
        evidenceRef: ref.id,
      };
    }

    const evidencePayload = evidenceRecord.payload as Record<string, unknown>;

    // Must be kind: evidence.
    if (evidencePayload.kind !== 'evidence') {
      return {
        code: 'EVIDENCE_NOT_SUPPORTING',
        message: `Record ${ref.id} referenced by training record ${recordId} is not an evidence record (kind: ${evidencePayload.kind}).`,
        evidenceRef: ref.id,
      };
    }

    // Must carry assessment: supports.
    const assessment = evidencePayload.assessment as string | undefined;
    if (assessment !== 'supports') {
      return {
        code: 'EVIDENCE_NOT_SUPPORTING',
        message: `Evidence record ${ref.id} referenced by training record ${recordId} does not support the claim (assessment: ${assessment ?? 'none'}).`,
        evidenceRef: ref.id,
      };
    }
  }

  // All evidence refs are valid and supporting.
  return null;
}
