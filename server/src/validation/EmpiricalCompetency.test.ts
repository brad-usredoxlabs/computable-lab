/**
 * EmpiricalCompetency validation tests — evidence-backed training records.
 *
 * Verifies:
 * - Cross-record service rejects observed-execution/method-validation without evidenceRefs.
 * - Service accepts training-records with supporting EVD refs.
 * - Service rejects refutes/inconclusive/missing EVD records.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { validateEmpiricalCompetency } from './EmpiricalCompetency.js';
import type { RecordStore } from '../store/types.js';
import type { RecordEnvelope } from '../types/RecordEnvelope.js';
// evidence records in the mock store remain full envelopes.

describe('EmpiricalCompetency validation', () => {
  let mockStore: RecordStore;
  let evidenceRecords: Map<string, RecordEnvelope>;

  beforeEach(() => {
    // Mock store with evidence records.
    evidenceRecords = new Map();
    mockStore = {
      get: async (recordId: string) => {
        return evidenceRecords.get(recordId) ?? null;
      },
    } as unknown as RecordStore;
  });

  describe('Cross-record service validation', () => {
    it('rejects training-record without evidence refs when claiming method-validation', async () => {
      const subject = {
        recordId: 'TRR-NO-EVIDENCE',
        payload: {
          kind: 'training-record',
          id: 'TRR-NO-EVIDENCE',
          qualificationBasis: 'method-validation',
          // Missing evidenceRefs.
        },
      };

      const error = await validateEmpiricalCompetency(subject, mockStore);
      expect(error).not.toBeNull();
      expect(error?.code).toBe('EVIDENCE_REQUIRED');
      expect(error?.message).toContain('TRR-NO-EVIDENCE');
    });

    it('accepts training-record with supporting evidence', async () => {
      // Create a supporting evidence record.
      const evidenceRecord: RecordEnvelope = {
        recordId: 'EVD-SUPPORTS',
        schemaId: 'https://computable-lab.com/schema/computable-lab/evidence.schema.yaml',
        payload: {
          kind: 'evidence',
          id: 'EVD-SUPPORTS',
          assessment: 'supports',
        },
      };
      evidenceRecords.set('EVD-SUPPORTS', evidenceRecord);

      const subject = {
        recordId: 'TRR-WITH-EVIDENCE',
        payload: {
          kind: 'training-record',
          id: 'TRR-WITH-EVIDENCE',
          qualificationBasis: 'method-validation',
          evidenceRefs: [{ kind: 'record', type: 'evidence', id: 'EVD-SUPPORTS' }],
        },
      };

      const error = await validateEmpiricalCompetency(subject, mockStore);
      expect(error).toBeNull();
    });

    it('rejects refutes evidence', async () => {
      const evidenceRecord: RecordEnvelope = {
        recordId: 'EVD-REFUTES',
        schemaId: 'https://computable-lab.com/schema/computable-lab/evidence.schema.yaml',
        payload: {
          kind: 'evidence',
          id: 'EVD-REFUTES',
          assessment: 'refutes',
        },
      };
      evidenceRecords.set('EVD-REFUTES', evidenceRecord);

      const subject = {
        recordId: 'TRR-REFUTED',
        payload: {
          kind: 'training-record',
          id: 'TRR-REFUTED',
          qualificationBasis: 'observed-execution',
          evidenceRefs: [{ kind: 'record', type: 'evidence', id: 'EVD-REFUTES' }],
        },
      };

      const error = await validateEmpiricalCompetency(subject, mockStore);
      expect(error).not.toBeNull();
      expect(error?.code).toBe('EVIDENCE_NOT_SUPPORTING');
      expect(error?.message).toContain('refutes');
    });

    it('rejects missing evidence records', async () => {
      const subject = {
        recordId: 'TRR-MISSING-EVIDENCE',
        payload: {
          kind: 'training-record',
          id: 'TRR-MISSING-EVIDENCE',
          qualificationBasis: 'method-validation',
          evidenceRefs: [{ kind: 'record', type: 'evidence', id: 'EVD-NONEXISTENT' }],
        },
      };

      const error = await validateEmpiricalCompetency(subject, mockStore);
      expect(error).not.toBeNull();
      expect(error?.code).toBe('EVIDENCE_NOT_SUPPORTING');
      expect(error?.message).toContain('does not exist');
    });

    it('ignores supervised-training (no evidence requirement)', async () => {
      const subject = {
        recordId: 'TRR-SUPERVISED',
        payload: {
          kind: 'training-record',
          id: 'TRR-SUPERVISED',
          qualificationBasis: 'supervised-training',
          // No evidenceRefs.
        },
      };

      const error = await validateEmpiricalCompetency(subject, mockStore);
      expect(error).toBeNull();
    });
  });
});
