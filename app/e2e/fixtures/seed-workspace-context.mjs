/**
 * seed-workspace-context.mjs — the DISPOSABLE fixture for the
 * workspace-context browser proof (M6).
 *
 * Seeds, against a LIVE API (default http://localhost:3192 — this checkout's
 * stack; override with WCTX_API_URL), the minimum data the browser workflow
 * drives — and nothing else:
 *
 *   TWO ACTORS   USR-WCTX-ALPHA / USR-WCTX-BETA (user records)
 *   TWO PROJECTS STU-WCTX-A ("WCTX Egg Lipids") / STU-WCTX-B
 *                ("WCTX Second Project") — both owned by ALPHA
 *   ONE RUN      RUN-WCTX-1 (planned, linked to STU-WCTX-A via studyId —
 *                the parent endpoint resolves it for the strip)
 *   ONE ASSET    EXP-WCTX-1 (experiment in STU-WCTX-A — the project
 *                inventory's listed asset)
 *
 * Every record is WCTX-prefixed and every leg is IDEMPOTENT (GET first,
 * create on 404) — rerunning never duplicates. BETA owns NOTHING: as BETA the
 * browser sees no WCTX project and the Access read on ALPHA's run is denied
 * (the self-only leak posture).
 *
 * Usage:  node app/e2e/fixtures/seed-workspace-context.mjs
 * Teardown (optional): node app/e2e/fixtures/seed-workspace-context.mjs --delete
 */
const API = (process.env.WCTX_API_URL ?? 'http://localhost:3192').replace(/\/$/, '') + '/api';
const ALPHA = process.env.WCTX_ACTOR_A ?? 'USR-WCTX-ALPHA';
const BETA = process.env.WCTX_ACTOR_B ?? 'USR-WCTX-BETA';

async function call(method, path, { userId, body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(userId ? { 'x-user-id': userId } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json };
}

async function ensureRecord(recordId, payload, userId) {
  const existing = await call('GET', `/records/${recordId}`, { userId });
  if (existing.status === 200) {
    console.log(`ok    ${recordId} already present`);
    return existing.json;
  }
  // The records lane takes { schemaId, payload }; the payload itself carries
  // NO schemaId (unevaluatedProperties would reject it).
  const { schemaId, ...body } = payload;
  const created = await call('POST', '/records', {
    userId,
    body: { schemaId: schemaId ?? `https://computable-lab.com/schema/computable-lab/${body.kind}.schema.yaml`, payload: body },
  });
  if (created.status >= 200 && created.status < 300) {
    console.log(`seed  ${recordId} (${created.status})`);
    return created.json;
  }
  throw new Error(`seed ${recordId} failed: ${created.status} ${JSON.stringify(created.json)}`);
}

async function ensureUser(userId, username, displayName) {
  const existing = await call('GET', `/records/${userId}`, { userId: ALPHA });
  if (existing.status === 200) {
    console.log(`ok    ${userId} already present`);
    return;
  }
  const created = await call('POST', '/users', {
    userId: ALPHA,
    // Disposable fixture credential — never a real one.
    body: { username, displayName, email: `${username}@example.test`, password: 'wctx-disposable-pw' },
  });
  if (created.status >= 200 && created.status < 300) {
    console.log(`seed  ${userId} (${created.status})`);
    return;
  }
  // Fall back to the record lane if the identity route refuses.
  const asRecord = await call('POST', '/records', {
    userId: ALPHA,
    body: {
      schemaId: 'https://computable-lab.com/schema/computable-lab/user.schema.yaml',
      payload: {
      kind: 'user',
      recordId: userId,
      username,
      displayName,
      email: `${username}@example.test`,
      status: 'active',
      },
    },
  });
  if (asRecord.status >= 200 && asRecord.status < 300) {
    console.log(`seed  ${userId} via /records (${asRecord.status})`);
    return;
  }
  throw new Error(`seed user ${userId} failed: /users ${created.status} ${JSON.stringify(created.json)}; /records ${asRecord.status} ${JSON.stringify(asRecord.json)}`);
}

async function main() {
  const deleteMode = process.argv.includes('--delete');

  if (deleteMode) {
    for (const id of ['PRT-WCTX-1', 'VERB-WCTX-ADD', 'EXP-WCTX-1', 'RUN-WCTX-1', 'STU-WCTX-B', 'STU-WCTX-A']) {
      const out = await call('DELETE', `/records/${id}`, { userId: ALPHA });
      console.log(`del   ${id} (${out.status})`);
    }
    console.log('teardown done (users kept — they are inert identity rows)');
    return;
  }

  await ensureUser(ALPHA, 'wctx-alpha', 'WCTX Actor Alpha');
  await ensureUser(BETA, 'wctx-beta', 'WCTX Actor Beta');

  await ensureRecord('STU-WCTX-A', {
    kind: 'study',
    recordId: 'STU-WCTX-A',
    title: 'WCTX Egg Lipids',
    shortSlug: 'wctx-egg-lipids',
  }, ALPHA);

  await ensureRecord('STU-WCTX-B', {
    kind: 'study',
    recordId: 'STU-WCTX-B',
    title: 'WCTX Second Project',
    shortSlug: 'wctx-second-project',
  }, ALPHA);

  await ensureRecord('RUN-WCTX-1', {
    kind: 'run',
    recordId: 'RUN-WCTX-1',
    status: 'planned',
    title: 'WCTX three-sample GC run',
    studyId: 'STU-WCTX-A',
  }, ALPHA);

  await ensureRecord('EXP-WCTX-1', {
    kind: 'experiment',
    recordId: 'EXP-WCTX-1',
    title: 'WCTX egg lipid extraction',
    shortSlug: 'wctx-egg-lipid-extraction',
    studyId: 'STU-WCTX-A',
  }, ALPHA);

  // A disposable verb definition for the fixture protocol's intent step.
  await ensureRecord('VERB-WCTX-ADD', {
    kind: 'verb-definition',
    id: 'VERB-WCTX-ADD',
    canonical: 'add',
    label: 'WCTX add (disposable fixture verb)',
  }, ALPHA);

  // A universal protocol filed into STU-WCTX-A (links.studyId) — the project
  // inventory's "Universal protocols" group lists it, giving the browser
  // proof a canonical record to open (and re-click for the no-duplicate gate).
  // Intent-bearing step + declared roles (the lint rules for newly authored
  // universal protocols).
  await ensureRecord('PRT-WCTX-1', {
    kind: 'protocol',
    recordId: 'PRT-WCTX-1',
    title: 'WCTX reference protocol',
    description: 'Disposable workspace-context fixture protocol.',
    version: '1.0.0',
    state: 'effective',
    roles: {
      labwareRoles: [
        {
          roleId: 'tube_rack',
          description: 'Fixture tube rack',
          expectedLabwareKinds: ['lbw-seed-tuberack-mixed-4x50ml-6x15ml'],
        },
      ],
      materialRoles: [
        { roleId: 'base_buffer', description: 'Fixture buffer', allowedMaterialIds: ['buffer'] },
      ],
    },
    parameters: [],
    phases: [
      { id: 'prep', label: 'WCTX preparation', ordinal: 1, templateRef: 'PHASE-PREPARATION' },
    ],
    steps: [
      {
        // An INTENT-bearing step: the intent arm closes the envelope, so it
        // carries NO literal payload keys (target/wells/material/volume_uL).
        stepId: 'wctx-step',
        phaseId: 'prep',
        ordinal: 1,
        kind: 'add_material',
        label: 'WCTX add buffer to A1',
        description: 'Disposable fixture step: add the base buffer.',
        intent: {
          semanticVerb: { ref: { kind: 'record', type: 'verb-definition', id: 'VERB-WCTX-ADD' } },
        },
      },
    ],
    links: { studyId: 'STU-WCTX-A' },
  }, ALPHA);

  // Proof of the self-only posture: ALPHA reads the run; BETA must NOT.
  const asAlpha = await call('GET', '/workspace-context/access?recordId=RUN-WCTX-1', { userId: ALPHA });
  const asBeta = await call('GET', '/workspace-context/access?recordId=RUN-WCTX-1', { userId: BETA });
  console.log(`check ALPHA access RUN-WCTX-1: ${asAlpha.status} (expect 200)`);
  console.log(`check BETA  access RUN-WCTX-1: ${asBeta.status} (expect 404)`);
  const parentAlpha = await call('GET', '/workspace-context/parent?recordId=RUN-WCTX-1', { userId: ALPHA });
  console.log(`check ALPHA parent RUN-WCTX-1: ${JSON.stringify(parentAlpha.json?.parent)} (expect authorized STU-WCTX-A)`);
  if (asAlpha.status !== 200 || asBeta.status !== 404) {
    throw new Error('self-only access posture NOT proven by the fixture');
  }
  console.log('fixture ready');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});