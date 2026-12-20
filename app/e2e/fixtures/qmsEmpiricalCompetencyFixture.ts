/**
 * Deterministic fixture seed for the Plan 4 empirical-competency e2e proof
 * (isolated :5218/:3218 stack — never live :5174/:3001).
 *
 * Seeds through the ordinary record API (the store is the only writer
 * authority — no side-loaded YAML), idempotently: every record is created
 * only when absent (probe GET first, per controlsEvaluationFixture).
 *
 * Seeded graph:
 *   PER-EMPIRICAL-OP (person)
 *   TRM-EMPIRICAL (training-material, the SOP canon)
 *   ASSERT-EMPIRICAL (assertion target of the evidence bundle)
 *   EVD-EMPIRICAL-PASS (evidence, assessment: supports, pinned to a result source)
 *   TRR-EMPIRICAL-TEST (training-record, qualificationBasis: method-validation,
 *     evidenceRefs -> EVD-EMPIRICAL-PASS)
 */
import type { APIRequestContext } from '@playwright/test'

const HEADERS = { 'x-user-id': 'USR-LOCAL-ADMIN', 'Content-Type': 'application/json' }
const SCHEMA = (name: string) => `https://computable-lab.com/schema/computable-lab/${name}.schema.yaml`

const ref = (id: string, type: string) => ({ kind: 'record', id, type })

export interface EmpiricalCompetencySeedResult { created: string[]; existing: string[] }

/**
 * Bundle-state precheck: this fixture seeds through ordinary record writes
 * authenticated with x-user-id only. Under POL-REGULATED (Plan 4 M1.1) that
 * identity is rejected with 401 IDENTITY_REQUIRED, and switching bundles back
 * requires a verified session — so the spec cannot self-heal a regulated
 * stack. Fail loudly with the actionable instruction instead of a confusing
 * seed error.
 */
async function assertSandboxBundle(request: APIRequestContext): Promise<void> {
  const response = await request.get('/api/config', { headers: HEADERS })
  if (!response.ok()) {
    // Config read unavailable (older stack / route missing) — proceed; the
    // seed itself will surface any identity rejection.
    return
  }
  const config = (await response.json()) as { lab?: { policyBundleId?: string } }
  const bundleId = config.lab?.policyBundleId
  if (bundleId && bundleId !== 'POL-SANDBOX') {
    throw new Error(
      `Empirical-competency fixture requires POL-SANDBOX (x-user-id seeding is ` +
        `zero-friction only there); active bundle is ${bundleId}. Restore it with ` +
        `PATCH /api/config {"lab":{"policyBundleId":"POL-SANDBOX"}} from a ` +
        `verified session, then re-run.`,
    )
  }
}

export async function seedEmpiricalCompetencyFixture(request: APIRequestContext): Promise<EmpiricalCompetencySeedResult> {
  const created: string[] = []
  const existing: string[] = []

  await assertSandboxBundle(request)

  const ensure = async (schema: string, payload: Record<string, unknown>) => {
    const recordId = String(payload.recordId ?? payload.id)
    const probe = await request.get(`/api/records/${recordId}`, { headers: HEADERS })
    if (probe.ok()) {
      existing.push(recordId)
      return
    }
    const response = await request.post('/api/records', {
      headers: HEADERS,
      data: { schemaId: SCHEMA(schema), payload },
    })
    if (!response.ok()) {
      throw new Error(`Seed failed for ${recordId}: ${response.status()} ${await response.text()}`)
    }
    created.push(recordId)
  }

  await ensure('person', {
    kind: 'person',
    id: 'PER-EMPIRICAL-OP',
    displayName: 'Empirical Operator',
    status: 'active',
  })

  await ensure('training-material', {
    kind: 'training-material',
    id: 'TRM-EMPIRICAL',
    title: 'Empirical competency SOP',
    materialType: 'sop',
  })

  // Global scope: the assertion lint's context floor only blocks scoped
  // (non-global) assertions without context_refs.
  await ensure('assertion', {
    kind: 'assertion',
    id: 'ASSERT-EMPIRICAL',
    scope: 'global',
    statement: 'The empirical competency control passes under method validation.',
  })

  // Evidence bundle: assessment supports. Lint floor (evidence.lint.yaml):
  // a stance-bearing bundle needs a context-typed source (the WHY arm).
  await ensure('evidence', {
    kind: 'evidence',
    id: 'EVD-EMPIRICAL-PASS',
    sources: [
      { type: 'result', ref: ref('RES-EMPIRICAL-PASS', 'result') },
      { type: 'context', ref: ref('CTX-EMPIRICAL-PASS', 'context') },
    ],
    supports: [ref('ASSERT-EMPIRICAL', 'assertion')],
    assessment: 'supports',
    evaluated_at: new Date().toISOString(),
  })

  // Training record with method-validation qualification + evidence ref.
  await ensure('training-record', {
    kind: 'training-record',
    id: 'TRR-EMPIRICAL-TEST',
    personRef: ref('PER-EMPIRICAL-OP', 'person'),
    trainingMaterialRef: ref('TRM-EMPIRICAL', 'training-material'),
    status: 'passed',
    completedAt: new Date().toISOString(),
    qualificationBasis: 'method-validation',
    evidenceRefs: [ref('EVD-EMPIRICAL-PASS', 'evidence')],
    notes: 'Plan 4 e2e fixture: method-validation competency backed by a passing control.',
  })

  return { created, existing }
}