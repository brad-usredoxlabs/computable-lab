/**
 * M1: the evidence-backed-set contract, exercised over the REAL schema/
 * corpus through the shared record harness (real Ajv validator, real
 * LintEngine, real schema registry — the same authorities the record store
 * enforces) plus the generic domain-profile loader.
 *
 * Acceptance covered here:
 *  - a fully-evidenced taxon set (CURIE identities) is schema-valid,
 *    lint-clean and domain-profile-clean, and the store accepts it;
 *  - an unsupported member is refused: empty evidenceRefs (AJV minItems +
 *    lint R1) and an evidence ref missing its revision pin (lint R1);
 *  - a prevalence statement without its meaning is refused (AJV required +
 *    lint R2);
 *  - a set without a source pin is refused (AJV minItems + lint R3);
 *  - taxon meaning stays DATA: the CURIE identity constraint comes from
 *    schema/knowledge/domain-profiles/taxon.yaml, applied generically —
 *    a non-CURIE identity is a violation and an unknown profile identity
 *    is itself a violation. No organism list or code branching anywhere.
 */

import { describe, expect, it } from 'vitest';
import { create, recordHarness } from '../../contracts/recordHarness.js';
import { validateDomainProfile } from '../DomainProfiles.js';
import { targetSetSchema } from './TargetSet.js';

const EBS = 'evidence-backed-set';

/** A fully valid, fully-evidenced taxon target set (CURIE identities). */
const validSet = {
  kind: 'evidence-backed-set',
  id: 'EBS-TARGET-CONTRACT-1',
  title: 'Taxon target set from reviewed paper claims',
  ownerUserId: 'USR-CONTRACT',
  domainProfile: 'taxon',
  cohort: 'Mouse liver phospholipid fractions under comparable treatment conditions',
  prevalence: {
    meaning: 'proportion of the cohort in which the member was observed',
    basis: 'single reviewed paper, one measurement context',
    value: 0.5,
  },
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
    {
      identity: { id: 'cf:homo-sapiens-target', label: 'Human target (lab-punned term)' },
      label: 'Human target (lab-punned term)',
      evidenceRefs: [{ recordId: 'CLM-2', revisionId: 'REV-CLM-2', kind: 'claim' }],
    },
  ],
  sourceRevisions: [
    { recordId: 'PAPER-1', revisionId: 'REV-PAPER-1', kind: 'paper-source' },
    { recordId: 'PUB-1', revisionId: 'REV-PUB-1', kind: 'publication' },
  ],
};

describe('evidence-backed-set contract (real Ajv + lint + domain profiles)', () => {
  it('accepts a fully-evidenced taxon set: schema-valid, lint-clean, profile-clean, store-accepted', async () => {
    const f = await recordHarness();
    try {
      const schema = f.ctx.validator.validate(validSet, targetSetSchema);
      expect(schema.errors ?? []).toEqual([]);
      expect(schema.valid).toBe(true);
      expect(f.ctx.lintEngine.lint(validSet, targetSetSchema).violations).toEqual([]);
      expect(await validateDomainProfile(validSet)).toEqual([]);
      // The real store (Ajv + lint as gate) accepts the record.
      const created = await create(f.ctx, EBS, validSet);
      expect(created.schemaId).toBe(targetSetSchema);
      expect((created.payload as { members: unknown[] }).members).toHaveLength(2);
    } finally {
      await f.close();
    }
  });

  it('rejects an unsupported member: empty evidenceRefs (AJV minItems + lint R1)', async () => {
    const f = await recordHarness();
    try {
      const bad = {
        ...validSet,
        id: 'EBS-TARGET-CONTRACT-2',
        members: [
          { identity: { id: 'NCBI:txid10090', label: 'Mouse' }, label: 'Mouse', evidenceRefs: [] },
        ],
      };
      const schema = f.ctx.validator.validate(bad, targetSetSchema);
      expect(schema.valid).toBe(false);
      expect(schema.errors?.some((e) => e.keyword === 'minItems')).toBe(true);
      const lint = f.ctx.lintEngine.lint(bad, targetSetSchema);
      expect(lint.violations.some((v) => v.ruleId === 'ebs-member-evidence-refs')).toBe(true);
      // The store refuses the record it cannot validate.
      const created = await f.ctx.store.create({
        envelope: { recordId: 'EBS-TARGET-CONTRACT-2', schemaId: targetSetSchema, payload: bad },
      });
      expect(created.success).toBe(false);
    } finally {
      await f.close();
    }
  });

  it('rejects an evidence reference that is not pinned to a revision (lint R1)', async () => {
    const f = await recordHarness();
    try {
      const bad = {
        ...validSet,
        id: 'EBS-TARGET-CONTRACT-3',
        members: [
          {
            identity: { id: 'NCBI:txid10090', label: 'Mouse' },
            label: 'Mouse',
            evidenceRefs: [{ recordId: 'CLM-1', revisionId: '', kind: 'claim' }],
          },
        ],
      };
      const lint = f.ctx.lintEngine.lint(bad, targetSetSchema);
      expect(lint.violations.some((v) => v.ruleId === 'ebs-member-evidence-refs')).toBe(true);
    } finally {
      await f.close();
    }
  });

  it('rejects a prevalence statement without its meaning (AJV required + lint R2)', async () => {
    const f = await recordHarness();
    try {
      const bad = { ...validSet, id: 'EBS-TARGET-CONTRACT-4', prevalence: { value: 0.5 } };
      const schema = f.ctx.validator.validate(bad, targetSetSchema);
      expect(schema.valid).toBe(false);
      expect(
        schema.errors?.some((e) => e.keyword === 'required' && e.path.includes('prevalence')),
      ).toBe(true);
      expect(
        f.ctx.lintEngine.lint(bad, targetSetSchema).violations.some(
          (v) => v.ruleId === 'ebs-prevalence-meaning',
        ),
      ).toBe(true);
    } finally {
      await f.close();
    }
  });

  it('rejects a set without a source pin (AJV minItems + lint R3)', async () => {
    const f = await recordHarness();
    try {
      const bad = { ...validSet, id: 'EBS-TARGET-CONTRACT-5', sourceRevisions: [] };
      const schema = f.ctx.validator.validate(bad, targetSetSchema);
      expect(schema.valid).toBe(false);
      expect(schema.errors?.some((e) => e.keyword === 'minItems')).toBe(true);
      expect(
        f.ctx.lintEngine.lint(bad, targetSetSchema).violations.some(
          (v) => v.ruleId === 'ebs-source-revision-pins',
        ),
      ).toBe(true);
    } finally {
      await f.close();
    }
  });

  it('holds taxon meaning as DATA: the declared CURIE constraint is applied generically', async () => {
    const f = await recordHarness();
    try {
      // A member identity that is not CURIE-shaped violates the taxon
      // profile — the constraint comes from the data file, not code.
      const nonCurie = {
        ...validSet,
        id: 'EBS-TARGET-CONTRACT-6',
        members: [
          {
            identity: { id: 'not a curie', label: 'Mouse' },
            label: 'Mouse',
            evidenceRefs: [{ recordId: 'CLM-1', revisionId: 'REV-1', kind: 'claim' }],
          },
        ],
      };
      const violations = await validateDomainProfile(nonCurie);
      expect(violations.some((v) => v.path === '$.members[0].identity.id' && /CURIE/.test(v.message))).toBe(
        true,
      );
      // An unknown profile identity is itself a violation: profiles are data
      // and must exist to be applied.
      const unknown = await validateDomainProfile({ ...validSet, domainProfile: 'does-not-exist' });
      expect(unknown.some((v) => v.path === '$.domainProfile')).toBe(true);
      // The generic core applies no taxon constraint when no profile is named.
      const { domainProfile: _profile, ...generic } = validSet;
      expect(await validateDomainProfile(generic)).toEqual([]);
      // The taxon profile file declares no organism vocabulary.
      const { readFile } = await import('node:fs/promises');
      const text = await readFile(
        new URL('../../../../schema/knowledge/domain-profiles/taxon.yaml', import.meta.url),
        'utf-8',
      );
      for (const organism of ['Homo sapiens', 'Mus musculus', 'Escherichia', 'organism:']) {
        expect(text.toLowerCase()).not.toContain(organism.toLowerCase());
      }
    } finally {
      await f.close();
    }
  });
});
