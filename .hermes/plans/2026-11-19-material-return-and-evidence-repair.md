# Material return and evidence fidelity repair

The selected record returned by a creation journey must authoritatively bind
the corresponding component in any argument declared cardinality: many. Each
entry retains its own slot identity, so answering one ingredient neither drops
another ingredient nor suppresses its unresolved question. Scalar contracts
retain their existing identity semantics. Use the vocabulary's itemNounField;
no chemistry names or argument-name switches in the compiler.

Stored evidence text must survive YAML round trips exactly, including carriage
returns, whitespace-only lines and nonprintable characters. Source quotations
remain checked against the cited source page. Reusing a saved source regenerates
its transcription from the identical original bytes, allowing damaged legacy
transcriptions to recover while keeping original files and checksums unchanged.
Extraction consumes the stored, reread source rather than a transient variant.

Compilation of a material/product review must not publish material, product,
formulation or stock records. The native accept boundary publishes reviewed
records; source documents and recoverable extraction drafts may already exist.
Audit the reported searchable drafts separately from explicitly committed intake
records and preserve existing scientist data. A saved material and catalog item
remain distinct layers even when their labels match.

Verify the composition answer through the real deterministic compiler and
journey checkpoint; verify evidence fidelity before and after stored source
reuse; verify catalog search before and after native review acceptance. Browser
exercise uses isolated test records, never accepts operations on real runs.

## Verification and live repair — 2026-11-19

- The shared checkpoint/compiler lifecycle passes all 48 cases, including a
  returned vendor product inside a composition, original well selection,
  restart/retry, and preservation of unrelated actions. The focused resolver,
  stored-source, and parser checks pass all 38 tests; the vendor API/draft
  checks pass all 24; the affected UI checks pass all 17.
- Two mobile Chromium cases pass at widths 390 and 320, with light and dark
  themes. Those browser cases stub intake responses; the real server's review
  and compiler boundaries are checked separately.
- The broader server selection passes 174 tests with two pre-existing failures
  in compositionDecomposition.test.ts, reproduced before this change. Server
  type checking still reports six pre-existing multipart typing errors; app
  type checking still reports ten pre-existing form/test typing errors.
- On :5193, five damaged stored transcriptions were regenerated from the
  checksum-verified original files. All three affected extraction reviews now
  have zero unsupported quotations. The original bytes and saved material and
  catalog product are unchanged. Only the extraction referenced by the saved
  product was repaired from pending_review to promoted.
- Recompiled the blocked review using its existing mappings (including the
  scientist's package-size and ontology choices) through /api/drafts/compile
  into an isolated preview: canAccept=true, diagnostics=[]. No acceptance was
  submitted. Content fingerprints for both real runs and event graphs, the
  material, and the catalog product were unchanged.
- No leaked ai-draft material records were found in this server's catalog.
  The native intake test verifies that an unaccepted review yields no catalog
  search hit. A saved intake identity persists independently of acceptance of
  a later plate operation; proposed material lifecycle status alone does not
  identify an unaccepted native preview. Keep that distinction when auditing
  any additional reported draft hit rather than deleting scientist records.

Private verification logs, source backups, checksum receipts, and the isolated
review response are in
~/.local/state/computable-bezafibrate-20261119/. The code is synchronized across
:5174, :5192, :5193, and :5396; all four health endpoints return 200. Record
stores remain separate between ports.
