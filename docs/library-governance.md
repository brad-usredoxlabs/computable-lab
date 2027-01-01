# Governance follows use

This is a pilot implementation of [principle 26](../specifications/computable-lab-principles.md) in the QMS checkout. The [delivery plan](../specifications/library-use-governance-implementation-plan.md) defines the production release gates.

## Walk through a decision

Open `/governance/library`. Add a publication and select a passage. Record a citation for an experiment. Use the same passage as an acceptance criterion. The citation remains valid and an independent review appears under Decisions. A reviewer must have access to both records. The review covers the named destination, purpose, scope and revisions. Change the source audience or destination content and inspect the stale decision. Private notes remain separate from the publication.

The record editor checks saved content for library IDs, identifiers, titles and exact phrases. The prompt opens a proposed use. No approval comes from a match. The same workflow works with AI disabled. The model has three read tools, `inspect_governance`, `source_use_changes` and `reviewed_passages`. For example, use Inspect CLL with real accessible IDs in place of the placeholders.

```cll
SHOW TYPES;
DESCRIBE OPERATION associate_source;
DESIGN reliance USING associate_source FROM @"source-id" ON @"target-id" WITH destination_field = "acceptance_criterion", purpose = ?purpose;
SHOW REQUIREMENTS FOR reliance;
```

CLL inspection cannot write or sign. The application posts typed proposals to `/api/governance/library`. The compiler recomputes requirements before an effect. Formal decisions require a verified session and fresh credentials. QA can activate a proposed local class for a publication type and field after reviewing its impact. Local classes can raise citation or parameter use to independent review. New predicate implementations require code review.

## Configure a pilot

1. Use an isolated repository and follow [QMS integrity setup](qms-integrity.md) before the first acquisition. Protect the publisher, approvals manifest, trust pin, role roster and service configuration separately from record writers. Keep the signed and unsigned journals separate. There is no automatic signing of old history.
2. Grant the appropriate application role and enroll the signer in the protected roster. Distribution and class review require a lab administrator enrolled as auditor. Method reviews and execution signatures require reviewer and approver respectively. A PI needs explicit access to project evidence. Assigning custody preserves attribution and requires an existing reader.
3. For an independently cleared edition, place an entry in `$CL_QMS_HOME/approved-editions.json` keyed by the verified revision. The revision is the canonical content hash of the ordered identifier, title, document type, extracted text and PDF digest (null for text only). Verify the actual edition before listing it. For example, replace the placeholder with its 64-character digest.

```json
{"<edition digest>":{"evidence":"Distribution review R-24","model":false}}
```

The default lab request distributes an exact cleared edition. Other uploads remain private during review. Changing the manifest affects future acquisitions. Use withdrawal to revoke an existing edition. A distribution grant does not imply permission to send text to a model. Native controlled instructions currently remain human-readable only.

## Verify and recover

Keep protected backups of the repository-specific SQLite journal, publisher marker and adjacent PDF files under `dataDir/governance/library`. The journal contains sensitive text and private annotations. Use a consistent snapshot and an independently held public key. Record the head externally for each snapshot.

```sh
node server/verify-library.mjs /snapshot/demo.uses.sqlite /trusted/trust.pem demo "$EXPECTED_HEAD"
```

Omit the last argument to inspect the current head. Verification checks the signed chain and PDF hashes. A signature alone cannot detect restoration of an older valid snapshot. Compare against the external checkpoint. A Git merge cannot create a signed use receipt. This guarantee depends on keeping signing keys and publisher code under separate control.

QA can inspect visible dependencies in Decisions and retrieve receipt metadata at `/api/governance/library?export=1`. Set `CL_LIBRARY_SUGGESTIONS=off` and restart to disable prompts while retaining enforcement. Restore a failed journal from a verified snapshot before resuming publication. Never delete the marker to bypass a mismatch.

## Remaining release gates

- Phase 0 uses the shared parser, library registry and filtered catalogue in this checkout. Reconcile the separate integration workbench and historical collections before migration.
- Phases 1–3 support bounded CLL inspection, rights-aware intake and explicit passage use. Exact matching misses paraphrases and cannot establish that a scientist relied on a source.
- Phase 4 guards run start and controlled document release. Complete report publication, parameter provenance and all alternate retrieval paths including caches, embeddings and any external gateway before production enforcement.
- Phase 5 covers explicit custody, project visibility and independent class review. Mandatory PI oversight, investigator offboarding, competing claims and derivative export policy need end-to-end validation and further implementation.
- Phase 6 provides scoped inventory, withdrawal, stale checks and offline verification. Historical rights reconciliation, automated external checkpoints and pilot measurements remain open. Do not widen historical access on import.
