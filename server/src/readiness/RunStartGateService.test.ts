/**
 * RunStartGateService.test.ts — spec paragraphs 17-20: run start is gated by
 * the ACTIVE policy bundle over the run's readiness report.
 *
 * The gate is pure interpretation: it runs the REAL generateReadinessDiagnostics
 * over hand-built ReadinessReport fixtures and the REAL policy bundles loaded
 * from schema/core/policy-bundles (same loader pattern as
 * governanceStrictness.test.ts). No invented dispositions — sandbox allows,
 * tracked confirms, regulated denies.
 */
import { describe, it, expect } from 'vitest';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { PolicyBundleService } from '../policy/PolicyBundleService.js';
import type { ReadinessReport } from './ReadinessReportService.js';
import { evaluateRunStartGate } from './RunStartGateService.js';

const here = dirname(fileURLToPath(import.meta.url));
const BUNDLES_DIR = join(here, '../../../schema/core/policy-bundles');

function loadPolicyService(): PolicyBundleService {
  const service = new PolicyBundleService();
  const count = service.loadFromDir(BUNDLES_DIR);
  // Non-vacuity guard: the real YAMLs must actually be loaded.
  expect(count).toBeGreaterThanOrEqual(2);
  expect(service.getBundle('POL-SANDBOX')).toBeDefined();
  expect(service.getBundle('POL-TRACKED')).toBeDefined();
  expect(service.getBundle('POL-REGULATED')).toBeDefined();
  return service;
}

const policyService = loadPolicyService();

// ---------------------------------------------------------------------------
// Hand-built ReadinessReport fixtures (minimal literals mirroring the interface)
// ---------------------------------------------------------------------------

function reportWith(opts: {
  calibrationStatus: 'current' | 'due_soon' | 'overdue' | 'never_calibrated' | 'not_required';
  authStatus: 'authorized' | 'expired' | 'suspended' | 'no_authorization';
}): ReadinessReport {
  const overdue = opts.calibrationStatus === 'overdue'
  const daysUntilDue = overdue ? -10 : opts.calibrationStatus === 'due_soon' ? 5 : 100
  return {
    plannedRunId: 'PLR-TEST',
    overallStatus: opts.calibrationStatus === 'overdue' ? 'blocked' : 'ready',
    operator: {
      personId: 'P-1',
      authorization: {
        personId: 'P-1',
        status: opts.authStatus,
        matchingAuthorizations: opts.authStatus === 'no_authorization'
          ? []
          : [{ id: 'AUTH-1', status: 'active', effectiveAt: '2025-01-01T00:00:00.000Z', supervisedOnly: false }],
        trainingGaps: [],
      },
    },
    equipment: [{
      equipmentId: 'EQ-1',
      name: 'Test Instrument',
      calibration: {
        equipmentId: 'EQ-1',
        status: opts.calibrationStatus,
        lastCalibration: { id: 'CAL-1', performedAt: '2025-01-01T00:00:00.000Z', status: 'passed' },
        dueAt: '2026-01-01T00:00:00.000Z',
        daysSinceLast: 200,
        daysUntilDue,
      },
    }],
    summary: { totalEquipment: 1, calibrationIssues: opts.calibrationStatus === 'current' ? 0 : 1, authorizationIssues: 0, trainingGaps: 0 },
  };
}

const overdueCalAuthorized = reportWith({ calibrationStatus: 'overdue', authStatus: 'authorized' });
const noAuthCleanCal = reportWith({ calibrationStatus: 'current', authStatus: 'no_authorization' });
const clean = reportWith({ calibrationStatus: 'current', authStatus: 'authorized' });

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

describe('evaluateRunStartGate interprets declared dispositions (§17-20)', () => {
  it('overdue calibration + authorized operator: sandbox allows, tracked confirms CAL_OVERDUE, regulated denies', () => {
    const sandbox = evaluateRunStartGate(overdueCalAuthorized, policyService.resolveSettings('POL-SANDBOX'));
    expect(sandbox.decision).toBe('allow');
    expect(sandbox.findings).toHaveLength(0);
    expect(sandbox.confirmationRequired).toEqual([]);

    const tracked = evaluateRunStartGate(overdueCalAuthorized, policyService.resolveSettings('POL-TRACKED'));
    expect(tracked.decision).toBe('confirm');
    expect(tracked.confirmationRequired).toContain('CAL_OVERDUE');

    const regulated = evaluateRunStartGate(overdueCalAuthorized, policyService.resolveSettings('POL-REGULATED'));
    expect(regulated.decision).toBe('deny');
    expect(regulated.confirmationRequired).toEqual([]);
  });

  it('no authorization under regulated → deny with AUTH_NONE in findings', () => {
    const regulated = evaluateRunStartGate(noAuthCleanCal, policyService.resolveSettings('POL-REGULATED'));
    expect(regulated.decision).toBe('deny');
    expect(regulated.findings.map(f => f.code)).toContain('AUTH_NONE');
  });

  it('clean report → allow under sandbox, tracked, and regulated', () => {
    for (const bundle of ['POL-SANDBOX', 'POL-TRACKED', 'POL-REGULATED'] as const) {
      const decision = evaluateRunStartGate(clean, policyService.resolveSettings(bundle));
      expect(decision.decision, `${bundle} should allow a clean report`).toBe('allow');
      expect(decision.findings).toHaveLength(0);
    }
  });

  it('findings arrays carry the diagnostic codes of non-allowed diagnostics', () => {
    const tracked = evaluateRunStartGate(overdueCalAuthorized, policyService.resolveSettings('POL-TRACKED'));
    expect(tracked.findings.map(f => f.code)).toContain('CAL_OVERDUE');
    // Every finding is a non-allowed diagnostic; allowed diagnostics never leak in.
    for (const f of tracked.findings) expect(f.disposition).not.toBe('allowed');

    const regulated = evaluateRunStartGate(overdueCalAuthorized, policyService.resolveSettings('POL-REGULATED'));
    expect(regulated.findings.map(f => f.code)).toContain('CAL_OVERDUE');
  });
});
