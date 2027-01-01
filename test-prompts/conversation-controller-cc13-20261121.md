# CC-13: conversation-owned GC comparison and provisional quantities

Implemented 2026-11-21, following CC-12. The component is `gc-analysis`; its
controller is the Conversation Controller. Source preparation, standard review,
matching, comparison, calibration and result acceptance belong to one original
run/thread. Intermediate standard completion does not finish the sample objective.
Native FormDraftService owns scientific changes. Preview/reject writes no science;
Accept queues a frozen analysis, and Run explicitly invokes the existing runner.
Reload and device recovery inspect saved state without executing anything.

The run-specific AnalysisPage reuses GC integration review, CompareTraces and
ViewRenderer. Typed `GcAnalysisReference` completion returns pinned sample/result
references to the original dialogue. The page retains matching decisions, reference
fractions, integration units, calibration/preparation facts, overlay selections,
review identities and attempt history in controller metadata. Chat stays anchored.

## Scientific scope

The manual's matched acquisition pair is **20201024-RESTEK-RESTEK-H.D** and
**20201025-RESTEK-H-KERRYGOLD.D**, recorded as RESTEK_H_FAME.M. The older
RES35077-5.D used for CC-12 proves its archived-data handoff; it is not this matched
manual pair and its candidate peaks cannot be qualified by forcing a count of 36.

Independent instrument CDF comparison agrees with the original v181 reader to the
export's floating-point precision (72,801 points, maximum absolute difference
0.007778 pA against a roughly 252,898 pA maximum). The integrator's old plateau
scan treated higher signal as within the apex band and could cross its own peak
window. New engine **ENG-PEAKINTEG-2 / 2.0.0** bounds the scan and uses absolute
distance from the apex. Engine 1 and its frozen scripts retain their old semantics.

Explicit area units normalize before queueing. Agilent's data-system area unit is
pA-sec (7890B Advanced Operation Manual, table 42):
https://www.agilent.com/cs/library/usermanuals/public/G3430-90015.pdf
Thus 100 pA*s means 100/60 pA*min. Existing 100 pA*min inputs are not reinterpreted.
The reviewed width/window settings yield **34 standard candidates and 43 sample
candidates**, not a qualified 36-peak standard. C6 and C8 are explicitly reviewed
provisional correspondences; candidate count or rank does not establish identity.

Relative output reports signal fraction, relative response and response-corrected
fraction over the **selected subset**, separately. For each reviewed component,
`q = sample_area / standard_area * nominal_standard_fraction`; percentages use the
sum of the selected q values. Fractions retain the complete mix denominator.
Compatibility, provisional identity, subset and common-response assumptions require
explicit review. These results are not absolute concentration, original-butter mass
percentages, complete FAME composition or confirmed fatty-acid identification.

Absolute quantities require actual lot/certificate, stock concentration and injected
standard dilution. The manual says the old vial preparation was uncertain; default
SAMPLE.XML fields are not preparation evidence. Each compound gets its own
provisional single-level through-origin response curve using the existing fitter.
This assumption does not demonstrate linearity. Quantification reuses the existing
inverse/range checks, then explicitly applies physical sample dilution once.
Vial concentration, prepared-sample concentration and optional original-sample FAME
mass remain separate columns. No fatty-acid conversion or recovery is inferred.
Missing facts, overlapping matches, null/saturated peaks and out-of-range results
remain unresolved. Current real files do not support absolute qualification.

## Result and recovery contract

A finished result requires the exact accepted native review, successful engine
provenance, immutable standard/sample/method/peak references, exact compound
identities and finite requested results. Certificate bytes and actual experimental
context are checked. Accepting an incomplete save cannot establish Analyzed.
Failed reanalysis preserves prior accepted results and actual execution history.
Changed source/context invalidates current verification while retaining history.
Analyzed and actual experimental Executed remain independent. Biological assertions,
claims and evidence remain later knowledge-layer operations (CC-15).

Large reviews exposed a YAML round-trip defect: duplicate JavaScript object
references produced aliases exceeding the safe reader's budget. Record serialization
now writes values without shared aliases, with a regression covering large reviews;
the reader's resource-exhaustion protection remains enabled.

## Validation and deployment

Private evidence directory: `/home/brad/.local/state/computable-cc13-20261121`.
Native tests exercise real FormDraftService, actor authorization, frozen revisions,
explicit Python execution, source preparation within the same controller task,
relative numeric checks, missing absolute facts, independent calibrated arithmetic,
failed reanalysis, source drift and analyzed read-back. Synthetic table/math inputs
are explicitly synthetic and are not instrument evidence.

Real browser evidence and deployment verification are recorded below after the
checks finish. Full standard qualification, actual lot/vial/sample preparation and
the continuous full corpus remain open; this receipt does not certify those outcomes.

The :5174 real-file browser case passed: desktop source selection and explicit
matching → native review → cold phone recovery after API restart → lost save
acknowledgement and reload → exactly one queued analysis → explicit Python run →
independent numeric read-back → accepted result → original conversation. At 390 px
the sticky accept button is visible. HarnessChatPane remains mounted. The two
source integrations remain separate and unchanged; reopening results launches no
engine. The original run payload remains unchanged, Analyzed is verified from the
accepted result, and experimental Executed stays false. The initial navigation
proposal is a deterministic fixture; this is native browser evidence, not a live
LLM planning qualification or continuous-corpus result.

Evidence: `browser-third.log`, `browser-5174/…/real-comparison-proof.json`, desktop
and phone screenshots. Earlier attempts exposed the missing sticky footer and
fixture-heavy startup timeout; both attempts are retained in private logs. Failed
setup fixtures were archived with original-source paths excluded.

Validation so far: native GC math/controller/recovery tests, 10 execution tests,
component/interaction/catalogue/schema and corpus contracts, 281 passing UI tests,
and Python integration/calibration/quantification/relative/report checks. Two
GC evidence route tests fail identically on the clean CC-12 baseline because their
mock environment lacks AiPanelProvider. Existing typecheck failures remain the
six server multipart declarations and ten app RJSF/Ajv/test typing errors; CC-13
introduces none after the final type check. Final deployment evidence follows.

The final :5193 browser case also passed from a fresh private run and original
conversation proposal, with the same source pair, desktop/phone review, API restart,
lost acknowledgement, single explicit execution, numeric read-back and pinned return.
For provisional C6/C8, relative responses are 0.018647011483242888 and
0.006634776728637932. Selected-subset signal percentages are 65.94649/34.05351;
response-corrected percentages are 73.75670/26.24330. These are deliberately distinct
quantities and do not quantify the original butter. Evidence is in
`browser-5193.log` and `browser-5193/…/real-comparison-proof.json`.

Release code commits: `907274e3f`, `2b1635f4f`. All four worktrees were fast-forwarded
and their API/web services refreshed (:5174, :5192, :5193, :5396). The obsolete
uninstalled `gc-comparison` placeholder is replaced by installed `gc-analysis`.
Calibration model artifacts and any file-backed input/result references retain
revision/checksum pins. The form exposes explicit provisional range extensions;
it supplies no automatic calibration range or preparation facts.

Final checks: 66 focused backend tests across the recorded suites; 282 passing UI
checks (plus the two independently reproduced baseline route failures); 127 Python
checks, one optional implementation check skipped. Typecheck retains only the
six server and ten app baseline errors. `git diff --check` passed.

All CC-13 disposable actors, scientific fixtures, task metadata and generated engine
outputs were archived under `disposable-fixtures`, without following original NAS
inputs. After both browser runs, **45 original source/reference files** matched their
recorded SHA-256 checksums; all **six protected scientist files** remained byte-for-byte
unchanged. Private proofs: `original-source-proof.json`, `scientist-after-final.json`
and the per-actor archive receipts. Full PS-10 contextual claims and PS-11 actual-run
browser coverage remain partial; no full corpus or complete standard qualification
is claimed by this release.
