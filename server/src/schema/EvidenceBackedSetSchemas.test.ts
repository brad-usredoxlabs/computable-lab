/**
 * M1: evidence-backed-set schema triplet + taxon domain profile, exercised
 * over the REAL schema/ directory (same harness as
 * AcquisitionPackageSchemas.test.ts): the real loader/registry/validator/
 * lint/UI pipeline, so the test exercises exactly what the store enforces.
 *
 * Covers:
 *  - the schema is registered and its kind resolves by $id;
 *  - a valid set passes; missing prevalence.meaning / empty members /
 *    member without evidenceRefs / unknown top-level key are rejected;
 *  - lint R1/R2/R3 (member evidence refs pinned, prevalence meaning,
 *    source revision pins) fire on the real engine;
 *  - the UI spec loads with zero errors;
 *  - the taxon DOMAIN PROFILE is data: DomainProfiles.ts applies the
 *    declared constraints generically (CURIE identity shape, label,
 *    evidence refs, prevalence meaning, source pins) and an unknown profile
 *    identity is itself a violation. No organism list exists anywhere.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAllSchemas } from '../schema/SchemaLoader.js';
import { createSchemaRegistry } from '../schema/SchemaRegistry.js';
import { createValidator } from '../validation/AjvValidator.js';
import { loadAllLintSpecs } from '../lint/LintSpecLoader.js';
import { createLintEngine } from '../lint/LintEngine.js';
import { createUISpecLoader, loadAllUISpecs } from '../ui/UISpecLoader.js';
import { domainProfiles, validateDomainProfile, type EvidenceBackedSetLike } from '../knowledge/DomainProfiles.js';

const SCHEMA_ID = (name: string) => `https://computable-lab.com/schema/computable-lab/${name}`;
const SCHEMA_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '../../../schema');
const EBS_ID = SCHEMA_ID('evidence-backed-set.schema.yaml');

/** A fully valid evidence-backed-set payload (neutral identities). */
const validSet: EvidenceBackedSetLike & Record<string, unknown> = {
  kind: 'evidence-backed-set',
  id: 'EBS-2026-TARGET-1',
  title: 'Taxon target set from reviewed paper claims',
  ownerUserId: 'USR-CONTRACT',
  domainProfile: 'taxon',
  cohort: 'Mouse liver phospholipid fractions under comparable treatment',
  prevalence: { meaning: 'proportion of the cohort in which the member was observed', value: 0.5 },
  method: 'Saved through native Paper Intake review of a pinned paper revision.',
  limitations: ['Single paper; one measurement context.'],
  members: [
    {
      identity: { id: 'NCBI:txid10090', label: 'Mouse (Mus musculus)' },
      label: 'Mouse (Mus musculus)',
      evidenceRefs: [
        { recordId: 'CLM-1', revisionId: 'REV-CLM-1', kind: 'claim' },
        { recordId: 'EVD-1', revisionId: 'REV-EVD-1', kind: 'evidence' },
      ],
      sourceSpans: [{ page: 1, firstLine: 10, startColumn: 3, label: 'Caption' }],
    },
  ],
  sourceRevisions: [
    { recordId: 'PAPER-1', revisionId: 'REV-PAPER-1', kind: 'paper-source' },
    { recordId: 'PUB-1', revisionId: 'REV-PUB-1', kind: 'publication' },
  ],
};

describe('evidence-backed-set schema', () => {
  let validator: ReturnType<typeof createValidator>;
  let registry: ReturnType<typeof createSchemaRegistry>;

  beforeAll(async () => {
    const loaded = await loadAllSchemas({ basePath: SCHEMA_DIR, recursive: true });
    registry = createSchemaRegistry();
    registry.addSchemas(loaded.entries);
    validator = createValidator();
    for (const id of registry.getTopologicalOrder()) {
      const entry = registry.getById(id);
      if (entry) validator.addSchema(entry.schema as never, id);
    }
  });

  it('is registered and the schema loader reports kind evidence-backed-set', () => {
    const entry = registry.getById(EBS_ID);
    expect(entry).toBeDefined();
    const schema = entry!.schema as { properties?: { kind?: { const?: string } } };
    expect(schema.properties?.kind?.const).toBe('evidence-backed-set');
  });

  it('accepts a valid set with all required fields', () => {
    const ok = validator.validate(validSet, EBS_ID);
    expect(ok.errors ?? []).toEqual([]);
    expect(ok.valid).toBe(true);
  });

  it('accepts a minimal set without the optional method/limitations/domainProfile', () => {
    const { method: _m, limitations: _l, domainProfile: _d, ...minimal } = validSet;
    const ok = validator.validate(minimal, EBS_ID);
    expect(ok.errors ?? []).toEqual([]);
    expect(ok.valid).toBe(true);
  });

  it('rejects a prevalence statement without its meaning (required)', () => {
    const bad = { ...validSet, prevalence: { value: 0.5 } };
    const ok = validator.validate(bad, EBS_ID);
    expect(ok.valid).toBe(false);
    expect(ok.errors?.some((e) => e.keyword === 'required' && e.path.includes('prevalence'))).toBe(true);
  });

  it('rejects an empty members list (minItems 1)', () => {
    const ok = validator.validate({ ...validSet, members: [] }, EBS_ID);
    expect(ok.valid).toBe(false);
    expect(ok.errors?.some((e) => e.keyword === 'minItems' && e.path === '/members')).toBe(true);
  });

  it('rejects a member without pinned evidence references (minItems 1)', () => {
    const bad = {
      ...validSet,
      members: [{ identity: { id: 'cf:unknown-thing' }, label: 'x', evidenceRefs: [] }],
    };
    const ok = validator.validate(bad, EBS_ID);
    expect(ok.valid).toBe(false);
  });

  it('rejects an evidence ref without a revision pin', () => {
    const bad = {
      ...validSet,
      members: [
        {
          identity: { id: 'cf:x' },
          label: 'x',
          evidenceRefs: [{ recordId: 'CLM-1' }],
        },
      ],
    };
    const ok = validator.validate(bad, EBS_ID);
    expect(ok.valid).toBe(false);
  });

  it('rejects a set without any source revision pin', () => {
    const ok = validator.validate({ ...validSet, sourceRevisions: [] }, EBS_ID);
    expect(ok.valid).toBe(false);
  });

  it('rejects an unknown top-level property (unevaluatedProperties: false)', () => {
    const ok = validator.validate({ ...validSet, notAField: 'nope' }, EBS_ID);
    expect(ok.valid).toBe(false);
  });
});

describe('evidence-backed-set lint (R1/R2/R3 over the real engine)', () => {
  let engine: ReturnType<typeof createLintEngine>;

  beforeAll(async () => {
    const result = await loadAllLintSpecs({ basePath: SCHEMA_DIR, recursive: true });
    expect(result.errors.filter((e) => e.path.includes('evidence-backed-set.lint.yaml'))).toEqual([]);
    engine = createLintEngine();
    for (const s of result.specs) engine.addSpec(s.name, s.spec);
  });

  it('lints a shape-valid set clean (zero violations)', () => {
    expect(engine.lint(validSet, EBS_ID).violations).toEqual([]);
  });

  it('R1: flags a member whose evidence refs are empty', () => {
    const bad = {
      ...validSet,
      members: [{ identity: { id: 'cf:x' }, label: 'x', evidenceRefs: [] }],
    };
    const lint = engine.lint(bad, EBS_ID);
    expect(lint.violations.some((v) => v.ruleId === 'ebs-member-evidence-refs')).toBe(true);
  });

  it('R1: flags an evidence ref without a revision pin', () => {
    const bad = {
      ...validSet,
      members: [
        {
          identity: { id: 'cf:x' },
          label: 'x',
          evidenceRefs: [{ recordId: 'CLM-1', revisionId: '' }],
        },
      ],
    };
    expect(engine.lint(bad, EBS_ID).violations.some((v) => v.ruleId === 'ebs-member-evidence-refs')).toBe(true);
  });

  it('R2: flags a prevalence statement without a meaning', () => {
    const bad = { ...validSet, prevalence: { value: 0.5 } };
    expect(engine.lint(bad, EBS_ID).violations.some((v) => v.ruleId === 'ebs-prevalence-meaning')).toBe(true);
  });

  it('R3: flags a set without any source revision pin', () => {
    const bad = { ...validSet, sourceRevisions: [] };
    expect(engine.lint(bad, EBS_ID).violations.some((v) => v.ruleId === 'ebs-source-revision-pins')).toBe(true);
  });
});

describe('evidence-backed-set UI spec', () => {
  it('loads evidence-backed-set.ui.yaml with zero spec errors', async () => {
    const loader = createUISpecLoader();
    const result = await loadAllUISpecs(loader, SCHEMA_DIR);
    expect(result.errors.filter((e) => e.path.includes('evidence-backed-set.ui.yaml'))).toEqual([]);
    expect(loader.has(EBS_ID)).toBe(true);
  });
});

describe('taxon domain profile — DATA, not code', () => {
  it('loads the taxon profile as data with the declared constraints', async () => {
    const profiles = await domainProfiles();
    const taxon = profiles.get('taxon');
    expect(taxon).toBeDefined();
    expect(taxon!.member?.identity?.curiePattern).toBeTruthy();
    expect(taxon!.member?.evidenceRefs?.minItems).toBe(1);
    expect(taxon!.set?.prevalenceMeaningRequired).toBe(true);
    expect(taxon!.set?.sourcePinsRequired).toBe(true);
  });

  it('holds no organism vocabulary: the profile file names no taxon', async () => {
    const { readFile } = await import('node:fs/promises');
    const text = await readFile(
      join(SCHEMA_DIR, 'knowledge', 'domain-profiles', 'taxon.yaml'),
      'utf-8',
    );
    // The profile must stay a shape/structure declaration: no organism lists.
    for (const organism of ['Homo sapiens', 'Mus musculus', 'Escherichia', 'organism:']) {
      expect(text.toLowerCase()).not.toContain(organism.toLowerCase());
    }
  });

  it('accepts a taxon set whose members satisfy the declared constraints', async () => {
    expect(await validateDomainProfile(validSet)).toEqual([]);
  });

  it('rejects a taxon member without a CURIE-style identity', async () => {
    const bad = {
      ...validSet,
      members: [{ label: 'free text only', evidenceRefs: [{ recordId: 'CLM-1', revisionId: 'REV-1' }] }],
    };
    const violations = await validateDomainProfile(bad);
    expect(violations.some((v) => v.path === '$.members[0].identity.id')).toBe(true);
  });

  it('rejects a taxon identity that is not CURIE-shaped', async () => {
    const bad = {
      ...validSet,
      members: [
        {
          identity: { id: 'not a curie', label: 'x' },
          label: 'x',
          evidenceRefs: [{ recordId: 'CLM-1', revisionId: 'REV-1' }],
        },
      ],
    };
    const violations = await validateDomainProfile(bad);
    expect(violations.some((v) => v.message.includes('CURIE'))).toBe(true);
  });

  it('rejects a taxon member without evidence references', async () => {
    const bad = {
      ...validSet,
      members: [{ identity: { id: 'cf:x' }, label: 'x', evidenceRefs: [] }],
    };
    const violations = await validateDomainProfile(bad);
    expect(violations.some((v) => v.path === '$.members[0].evidenceRefs')).toBe(true);
  });

  it('rejects a set without prevalence meaning or source pins', async () => {
    const bad = { ...validSet, prevalence: {}, sourceRevisions: [] };
    const violations = await validateDomainProfile(bad);
    expect(violations.some((v) => v.path === '$.prevalence.meaning')).toBe(true);
    expect(violations.some((v) => v.path === '$.sourceRevisions')).toBe(true);
  });

  it('treats an unknown profile identity as a violation (profiles are data and must exist)', async () => {
    const bad = { ...validSet, domainProfile: 'does-not-exist' };
    const violations = await validateDomainProfile(bad);
    expect(violations.some((v) => v.path === '$.domainProfile')).toBe(true);
  });

  it('applies no constraints when no profile is named (generic core)', async () => {
    const { domainProfile: _d, ...generic } = validSet;
    expect(await validateDomainProfile(generic)).toEqual([]);
  });
});