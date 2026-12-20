# Sequence Library

Stage 3 of the genomics plan, implemented 2026-11-26. The independent surface is
`/sequences/library`, also linked from project workspaces, Sequences and Ingestion.
`?project=STU-…` defaults destination filing; an explicit unfiled entry is supported.
`?collection=REV-…` reopens the exact saved collection for inspection.

## Scientific behavior

Upload or paste FASTA with an explicit DNA, RNA or protein alphabet. GenBank
search and accession retrieval use the existing NCBI connector. Search responses
retain the observed query, returned candidates, provider scope/truncation and
scientist inclusion/exclusion decisions. Accession retrieval retains the returned
FASTA response and its actual accession version; a mismatched requested version
is refused. Retrieval and selection precede reviewed import and do not publish
sequence records themselves.

Supplied input text and filename are retained once in the native review draft;
individual sequence provenance retains the header/name and input-text checksum.
This is a FASTA importer, not a GenBank feature-table parser. Annotations absent
from the retrieved response remain unknown. Files and retained retrieval batches
are bounded at 1 MiB. Oversized catalogues are explicitly refused at 10,000
records per kind rather than silently presenting a partial collection.

Existing sequences can be selected directly. Reuse inspection offers records
with the same normalized residues, label, alphabet, topology and source identity.
Equal bases with different provenance are shown separately and are not merged.
Every source and destination is authorized independently. Browsing another
project does not refile or copy its sequences.

Collections can contain one or more sequences, including protein sequences.
Saving pins each member to an immutable revision. Revising a collection creates
a new collection record whose `supersedes` references the exact previous version;
earlier records, snapshots and downstream analyses remain unchanged. The native
receipt returns both the collection record and its immutable revision.

Compatible nucleotide collections expose **Open saved version in MSA**. Navigation
passes the exact collection revision to the existing alignment surface in a new
conversation, preserving the curation in its original task. It neither accepts
pending edits nor runs MAFFT. Alignment remains an explicit action. Collection
curation alone asserts neither physical material availability nor assay fitness.

## Native component contract

`sequence-library` is enrolled under `native-ai-v1` in the component catalogue.
Its declarations live in `config/agent/components/sequence-library.yaml`,
`config/sequence-analysis/library.yaml` and
`schema/sequence-analysis/sequence-library.schema.yaml`.

`SequenceLibraryTaskService` owns actor-bound working metadata and delegates
scientific review/save to `FormDraftService` and the existing `SequenceService`.
The reviewable operations are `import_sequences`, `save_collection` and
`finish-sequence-library`. Finish binds a typed `SequenceLibraryReference` to
the accepted collection revision. Manual entry and accepted generic workspace
entry use the same owner. Generic `native_proposal` handles AI edits without a
new central intent, compiler branch or chat callback.

`chatContext()` supplies current fields, observed source identities/revisions,
review identity, proposal freshness and explicit evidence limits. The compact
model projection omits raw supplied/retrieved bases and response bodies.
`inspect_sequence_library` exposes full working input, selected records and
retained searches through source-bound read-only access. Inspection creates no
pins, fetches, scientific records or analysis runs. Source changes and competing
working edits invalidate the original inspection/proposal basis.

Reload preserves the original action and native review. Lost save acknowledgments
recover the accepted native receipt; duplicate acceptance returns the same saved
result. An unstarted review is never accepted by restoration. Rejecting a proposal
preserves the preceding working values without publishing sequences/collections.

## Qualification

Run `npm run qualify:component -- --id sequence-library` for the mandatory shared
and component-specific automated qualification. Domain fixtures cover unfiled and
shared sources, source authorization/freshness, exact versus different-source
reuse, immutable superseding collections, generic workspace/AI entry, native
review/rejection, duplicate saves, lost acknowledgments, versioned retrieval and
retained search decisions. Journey installation verifies the registered board.

Actual Chromium checks cover supplied FASTA upload, review/accept/reject, durable
reload, membership removal, independent read-back of the unchanged original and
new collection, desktop/390px/320px board layouts and focus, and exact-version MSA
handoff/reload with no implicit execution. The existing real-MAFFT regression
also passes. Provider responses and model proposals in automated fixtures are
deterministic; live public search and model planning are not certified here.

Existing intake/alignment routes and saved tasks remain supported. Stage 4 now adopts the alignment and region owners under the same profile; see
[their component contract](alignment-and-region-components.md). Stage 3 itself
did not qualify those owners. Repository typechecking retains the
pre-existing six server multipart diagnostics and ten app diagnostics, with no
new diagnostics attributable to this stage.
