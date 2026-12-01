# Versioned analysis rollout and qualification

The new-task default is declared in `config/agent/workflow-admission.yaml`.
GC standard review, GC comparison and the scoped DNA alignment adoption use
`evidence-v2`. The selector does not grant permissions, accept scientific meaning
or submit computation. The server pins its result when it creates an action;
models and browser commands cannot choose or overwrite that pin.

`analysis.workflowVersions` in application configuration can select an existing
registered version for new work, for example:

```yaml
analysis:
  workflowVersions:
    gc-review: legacy-v1
    gc-analysis: legacy-v1
    dna-alignment: legacy-v1
```

An operational rollback uses a compatible binary containing both versions and
this selection change. It does not check out an older binary that cannot read the
new sessions. Pinned actions continue with their original contract regardless of
the default. An unavailable pin fails visibly; it is never silently reassigned.
Unversioned GC actions with an existing working-analysis session use the working
reader. Other unversioned actions retain their legacy owner. Accepted legacy workspace receipts also retain their original contract when they create an owner after a default switch; already-pinned owners cannot be reclassified. New private sessions
carry `schemaVersion: 1`; reading an unversioned session does not rewrite it.
No historical record, review, signature, original file or approval is migrated by
these reads. Old internal acceptance receipts remain technical lineage, not new
scientific signoff evidence.

The authenticated read-only `/agent/workflows/:component` endpoint exposes the
same selection to routers. Retained-action lookup requires the original actor,
conversation and action. Completed-task projections preserve the source owner. Reopening the current surface reuses its owner, including one entered through a continuation, and retains unfinished fields and working-session identity.
Standalone historical GC inspection keeps its read-only compatibility surface.

## Consent scope and remaining legacy work

Workspace presentation and private GC exploration have no routine confirmation.
Ordinary deliberate Save commits the displayed decision directly. Regulated
final Save uses the applicable scientific review and existing scoped signatures.
A named analytical pre-run rule affects only its declared operation and presents
its reason. The rule does not prevent inspection of authorized raw evidence.

DNA alignment adopts the common selector and operation consent at direct project
entry, native scientific acceptance, and the explicit MAFFT execution boundary.
Import/collection publication remain scientific Save operations; parameter-plan
acceptance is mechanical. Current policy and source-scope authority are rechecked
inside native acceptance, including direct HTTP retries. A configured DNA
signature requirement fails closed with an explicit diagnostic: this scoped
adoption does not add a genomics signature UI or redesign the alignment editor.
These checks cover the task-owned DNA path; standalone genomics forms retain their existing native policies. No assertion of MAFFT numerical qualification follows from these policy tests.

Remaining legacy components are listed in
`config/agent/component-admission.yaml#legacyConsentComponents`. GC's old
operation-level routes are separately listed under `legacyConsentOperations` for
unfinished-review and historical recovery. Evidence-first actions reject these retired wizard operations. They are not the new-task journey.
Other sequence and genomics workflows are not declared migrated by the shared
framework tests. Removing their compatibility handlers requires a separate
migration and retained-record audit.

## Reproducible evidence

`config/agent/scientist-experience.yaml` and its Ajv schema define the shared
experience checks: zero routine confirmations before evidence, classified
scientific confirmations, explicit rule information for protected pre-execution
review, and identical frozen/saved/exported values. Generated component scaffolds
include failing cases for these obligations. Component suite results continue to
say `experience: not-run` until real journey evidence is supplied; a manifest or
a passing board test cannot certify the experience or numerical science.

Both GC browser campaigns use `scripts/qualification/experienceProbe.ts` to
observe actual visible traces and confirmation controls, including short-lived
dialogs. Observations survive reload. The analyzer compares the real native
scientific decision with the persisted comparison and JSON export. The standard
campaign checks native standard metadata readback and its pinned continuation.
The latter is not a claim that a separate standard-report export exists.

Run in isolated disposable data using the project's TypeScript runner:

```sh
node --import tsx scripts/gc/qualify-visual.ts --output /tmp/gc-regulated-new --samples 10 --policy regulated
node --import tsx scripts/gc/qualify-visual.ts --output /tmp/gc-ordinary-new --samples 2 --policy ordinary
node --import tsx scripts/gc/qualify-visual.ts --output /tmp/gc-strict-new --samples 2 --policy strict
node --import tsx scripts/gc/qualify-standard.ts --output /tmp/gc-standard-new
```

Each output directory must be new. The regulated campaign starts with ten files,
adds two more, preserves earlier integrations, exercises bulk selection, undo,
contextual re-integration, keyboard dismissal, 390/320px layouts, frozen Save,
a deliberately lost Save response, receipt retry, reload and exact JSON export.
The ordinary campaign asserts zero confirmation controls throughout. Strict
qualification first demonstrates the actual named run gate with raw data visible
and no engine execution, then removes that rule in the disposable fixture to
complete the remaining checks. It does not fabricate pre-run approval.

Reports distinguish first sample trace, first useful sample table, analytical
completion and Save time. Save timing includes the automated final-review gesture
when applicable. Native acceptance is measured for exactly one Git publication;
receipt retry publishes nothing. Cached reload/export must start no engine.
Independent native contracts exercise partial/failed/ambiguous results, background
work while freezing, source/access drift, uncertain outcomes and AI/manual use of
the same operations. Separate scientific fixtures remain necessary for chemical
identity, calibration, absolute quantity and instrument performance.

`gc-evidence-first` is the enrolled release campaign. The former
`gc-standard-to-analysis` campaign remains available for legacy compatibility.
Its old wizard is no longer the required new-work journey. The new Playwright
entry point is `app/e2e/gc-evidence-first.spec.ts`; set
`CLAB_TYPESCRIPT_LOADER` when the TypeScript loader is installed outside the repo,
and `GC_EVIDENCE_PLAN` to the retained qualification plan for fingerprinted proof.
Changed policies, schemas, implementation files, fixtures and scripts invalidate
the journey fingerprint. Browser evidence and scientific certification remain
separate dimensions.
