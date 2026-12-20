/**
 * Deterministic fixture seed for the Controls & QMS Plan 5 deviations +
 * auditor-packet e2e proof (isolated :5219/:3219 stack — never live
 * :5174/:3001, never the :3215/:3216 or :3217/:5217 fixture stacks).
 *
 * IDENTITY MODEL (deliberate, deterministic):
 *   The stack script (scripts/qms-deviations-private-stack.sh) provisions the
 *   local admin's fixture credential at startup via POST /api/auth/set-password
 *   (the self-service bootstrap window). Establishing a credential CLOSES the
 *   x-user-id admin bootstrap window BY DESIGN, so this fixture never uses
 *   x-user-id at all: it logs in (POST /api/auth/login) and performs every
 *   request — seeding, signature minting, probing — with the session token
 *   (x-cl-session), the strongest identity signal.
 *
 * Seeded through the ordinary record API (the store is the only writer
 * authority — no side-loaded YAML), idempotently: every record is created only
 * when absent (probe GET first, per qmsEmpiricalCompetencyFixture).
 *
 * Seeded graph (the run's complete evidence scope):
 *   RUN-QMS-DEV-1        (run, completed — the packet's subject)
 *   MCTX-QMS-DEV-1       (measurement-context, source_ref -> RUN, equipment_ref -> EQP)
 *   EQP-QMS-DEV-1        (equipment — the calibration/competency anchor)
 *   CAL-QMS-DEV-1        (calibration-record, equipmentRef -> EQP, status pass)
 *   ASN-QMS-DEV-1        (assertion, scope single_context, context_refs -> MCTX)
 *   MSR-QMS-DEV-1        (measurement, sourceRunRef -> RUN, measurementContextRef -> MCTX,
 *                         materialRef -> ALIQ)
 *   ALIQ-QMS-DEV-1       (aliquot, parent_material_instance_ref -> MATINST)
 *   MATINST-QMS-DEV-1    (material-instance, material_ref -> MAT)
 *   MAT-QMS-DEV-1        (material concept, domain chemical)
 *   EVD-QMS-DEV-FAIL     (evidence, assessment: refutes, refutes -> ASN,
 *                         sources: measurement_context MCTX + result MSR)
 *   PER-QMS-DEV-1        (person — the operator behind TRR/AUTH)
 *   TRM-QMS-DEV-1        (training-material — the SOP canon TRR is based on)
 *   TRR-QMS-DEV-1        (training-record, personRef -> PER, travels with AUTH)
 *   AUTH-QMS-DEV-1       (competency-authorization, scope.equipmentRefs -> EQP,
 *                         basis.trainingRecordRefs -> TRR)
 *   SIG-* (minted)       (signature, signedBy USR-LOCAL-ADMIN, action reviewed,
 *                         explicit meaning.statement, subject -> RUN — minted
 *                         through POST /signatures: signatures are SYSTEM-OWNED,
 *                         POST /records refuses them with SYSTEM_OWNED)
 *
 * EVD-QMS-DEV-FAIL is the FAILED CONTROL the deviation drafter stands on, and
 * RUN-QMS-DEV-1 is the run whose auditor packet is exported. The TRR/AUTH/SIG
 * records exist so the packet's training/competency and signature sections
 * (signer + timestamp + explicit meaning) are demonstrable in-browser
 * (browser check #3).
 */
import type { APIRequestContext } from '@playwright/test'

const SCHEMA = (name: string) => `https://computable-lab.com/schema/computable-lab/${name}.schema.yaml`

const ref = (id: string, type: string) => ({ kind: 'record', id, type })

export interface QmsDeviationSeedResult { created: string[]; existing: string[]; sessionToken: string }

/**
 * Fixture credential for the local admin — TEST-HARNESS data declared here
 * (and provisioned by the private-stack script at startup), never in product
 * code. The password is re-verified at login; if the stack's data dir was
 * provisioned with a different credential, login fails loudly below.
 */
export const FIXTURE_PASSWORD = 'qms-fixture-pass'
export const FIXTURE_USERNAME = 'Local Admin'

/**
 * Bundle-state precheck: this fixture needs a bundle that ALLOWS x-user-id /
 * session identity AND deviationDrafting — POL-TRACKED (the private stack's
 * declared posture). POL-REGULATED rejects header identity outright; POL-
 * SANDBOX would gate drafting (deny). Fail loudly with the actionable
 * instruction otherwise.
 */
async function assertTrackableBundle(request: APIRequestContext, headers: Record<string, string>): Promise<void> {
  const response = await request.get('/api/config', { headers })
  if (!response.ok()) {
    // Config read unavailable (older stack / route missing) — proceed; the
    // seed itself will surface any identity rejection.
    return
  }
  const config = (await response.json()) as { lab?: { policyBundleId?: string } }
  const bundleId = config.lab?.policyBundleId
  if (bundleId === 'POL-REGULATED' || bundleId === 'POL-SANDBOX') {
    throw new Error(
      `Plan 5 deviations fixture requires POL-TRACKED (identity allowed AND ` +
        `deviationDrafting offered); active bundle is ${bundleId}. Start the ` +
        `private stack (scripts/qms-deviations-private-stack.sh) which declares ` +
        `POL-TRACKED, then re-run.`,
    )
  }
}

export async function seedQmsDeviationFixture(bareRequest: APIRequestContext): Promise<QmsDeviationSeedResult> {
  const created: string[] = []
  const existing: string[] = []

  // -- 1. Log in: the session identity the ENTIRE fixture uses. The stack
  // script provisions the credential at startup (bootstrap window); a failed
  // login means the stack was not started via the script.
  const login = await bareRequest.post('/api/auth/login', {
    headers: { 'Content-Type': 'application/json' },
    data: { username: FIXTURE_USERNAME, password: FIXTURE_PASSWORD },
  })
  if (!login.ok()) {
    throw new Error(
      `Fixture login failed (${login.status()} ${await login.text()}). Start the stack with ` +
        `scripts/qms-deviations-private-stack.sh start — it provisions the fixture credential ` +
        `(POST /api/auth/set-password) before the backend is declared ready.`,
    )
  }
  const loginBody = (await login.json()) as { token?: string }
  if (!loginBody.token) throw new Error('Fixture login returned no session token')
  const sessionToken = loginBody.token
  const HEADERS = { 'x-cl-session': sessionToken, 'Content-Type': 'application/json' }

  await assertTrackableBundle(bareRequest, { 'x-cl-session': sessionToken })

  const ensure = async (schema: string, payload: Record<string, unknown>) => {
    const recordId = String(payload.recordId ?? payload.id)
    const probe = await bareRequest.get(`/api/records/${recordId}`, { headers: HEADERS })
    if (probe.ok()) {
      existing.push(recordId)
      return
    }
    const response = await bareRequest.post('/api/records', {
      headers: HEADERS,
      data: { schemaId: SCHEMA(schema), payload },
    })
    if (!response.ok()) {
      throw new Error(`Seed failed for ${recordId}: ${response.status()} ${await response.text()}`)
    }
    created.push(recordId)
  }

  // -- 2. The run — the packet's subject.
  await ensure('run', {
    kind: 'run',
    recordId: 'RUN-QMS-DEV-1',
    status: 'completed',
    title: 'Plan 5 deviation proof run',
  })

  // -- 3. Measurement context scoped to the run (source_ref -> run) + equipment.
  await ensure('measurement-context', {
    kind: 'measurement-context',
    id: 'MCTX-QMS-DEV-1',
    name: 'ROS fluorescence (failed positive control)',
    source_ref: ref('RUN-QMS-DEV-1', 'run'),
    equipment_ref: ref('EQP-QMS-DEV-1', 'equipment'),
    readout_def_refs: [ref('RDEF-QMS-DEV-644-665', 'readout-definition')],
  })

  await ensure('equipment', {
    kind: 'equipment',
    id: 'EQP-QMS-DEV-1',
    name: 'Plate reader (QMS proof)',
  })

  await ensure('calibration-record', {
    kind: 'calibration-record',
    id: 'CAL-QMS-DEV-1',
    equipmentRef: ref('EQP-QMS-DEV-1', 'equipment'),
    performedAt: '2026-11-01T00:00:00.000Z',
    dueAt: '2027-11-01T00:00:00.000Z',
    status: 'pass',
  })

  // -- 4. Assertion in the run's context (the thing the failed control refutes).
  await ensure('assertion', {
    kind: 'assertion',
    id: 'ASN-QMS-DEV-1',
    scope: 'single_context',
    statement: 'Rotenone produces ROS in viable cells under this measurement context.',
    context_refs: [ref('MCTX-QMS-DEV-1', 'measurement-context')],
  })

  // -- 5. Material provenance chain — every layer its own record (never collapsed).
  await ensure('material', {
    kind: 'material',
    id: 'MAT-QMS-DEV-1',
    name: 'Rotenone',
    domain: 'chemical',
  })
  await ensure('material-instance', {
    kind: 'material-instance',
    id: 'MATINST-QMS-DEV-1',
    name: 'Rotenone stock 10mM',
    material_ref: ref('MAT-QMS-DEV-1', 'material'),
  })
  await ensure('aliquot', {
    kind: 'aliquot',
    id: 'ALIQ-QMS-DEV-1',
    name: 'Aliquot 1 (QMS proof)',
    parent_material_instance_ref: ref('MATINST-QMS-DEV-1', 'material-instance'),
  })

  // -- 6. The measurement binding the run + context + material.
  await ensure('measurement', {
    kind: 'measurement',
    recordId: 'MSR-QMS-DEV-1',
    title: 'Read 1 (QMS proof)',
    assayType: 'plate_reader',
    sourceRunRef: ref('RUN-QMS-DEV-1', 'run'),
    measurementContextRef: ref('MCTX-QMS-DEV-1', 'measurement-context'),
    materialRef: ref('ALIQ-QMS-DEV-1', 'aliquot'),
  })

  // -- 7. Training / competency: AUTH links to the in-scope equipment (EQP) via
  // scope.equipmentRefs and names its training record (basis.trainingRecordRefs)
  // — the packet's training section pulls both in (equipment link + one-level
  // expansion).
  await ensure('person', {
    kind: 'person',
    id: 'PER-QMS-DEV-1',
    displayName: 'QMS Proof Operator',
    status: 'active',
  })
  await ensure('training-material', {
    kind: 'training-material',
    id: 'TRM-QMS-DEV-1',
    title: 'QMS deviation SOP',
    materialType: 'sop',
  })
  await ensure('training-record', {
    kind: 'training-record',
    id: 'TRR-QMS-DEV-1',
    personRef: ref('PER-QMS-DEV-1', 'person'),
    trainingMaterialRef: ref('TRM-QMS-DEV-1', 'training-material'),
    status: 'passed',
    completedAt: '2026-10-01T00:00:00.000Z',
  })
  await ensure('competency-authorization', {
    kind: 'competency-authorization',
    id: 'AUTH-QMS-DEV-1',
    personRef: ref('PER-QMS-DEV-1', 'person'),
    effectiveAt: '2026-10-02T00:00:00.000Z',
    status: 'active',
    basis: { trainingRecordRefs: [ref('TRR-QMS-DEV-1', 'training-record')] },
    scope: { equipmentRefs: [ref('EQP-QMS-DEV-1', 'equipment')] },
  })

  // -- 8. Signature bound to the run (in-scope subject): signer + timestamp +
  // explicit meaning — the packet's signature section renders all three.
  // Signatures are SYSTEM-OWNED (POST /records refuses with SYSTEM_OWNED): the
  // fixture mints through POST /signatures with password re-authentication —
  // the ordinary governed path, never a bypass.
  const SIG_STATEMENT = 'Reviewed the failed positive control and the deviation disposition for RUN-QMS-DEV-1.'
  let hasRunSignature = false
  const sigList = await bareRequest.get('/api/records?kind=signature&limit=100', { headers: HEADERS })
  if (sigList.ok()) {
    const sigBody = await sigList.json() as { records?: Array<{ payload?: { subject?: { recordId?: string } } }> }
    hasRunSignature = (sigBody.records ?? []).some(r => r.payload?.subject?.recordId === 'RUN-QMS-DEV-1')
  }
  if (!hasRunSignature) {
    const minted = await bareRequest.post('/api/signatures', {
      headers: HEADERS,
      data: {
        subject: { recordId: 'RUN-QMS-DEV-1' },
        action: 'reviewed',
        statement: SIG_STATEMENT,
        password: FIXTURE_PASSWORD,
      },
    })
    if (!minted.ok()) {
      throw new Error(`Signature mint failed: ${minted.status()} ${await minted.text()}`)
    }
    created.push('SIG-(minted)')
  } else {
    existing.push('SIG-(existing)')
  }

  // -- 9. The FAILED CONTROL: evidence refuting the assertion, with a context
  // arm (measurement_context) and a result arm (measurement). This is what the
  // deviation drafter stands on and what the packet reports verbatim.
  await ensure('evidence', {
    kind: 'evidence',
    id: 'EVD-QMS-DEV-FAIL',
    refutes: [ref('ASN-QMS-DEV-1', 'assertion')],
    assessment: 'refutes',
    status: 'active',
    sources: [
      { type: 'measurement_context', ref: ref('MCTX-QMS-DEV-1', 'measurement-context') },
      { type: 'result', ref: ref('MSR-QMS-DEV-1', 'measurement') },
    ],
    quality: {
      evaluator: 'USR-LOCAL-ADMIN',
      controlEvaluation: true,
      diagnostic: 'positive-control signal absent below detection limit',
    },
    evaluated_at: '2026-12-01T00:00:00.000Z',
    createdBy: 'USR-LOCAL-ADMIN',
  })

  return { created, existing, sessionToken }
}
