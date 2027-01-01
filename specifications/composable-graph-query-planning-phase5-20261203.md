# Composable query question planning — Phase 5

Implemented on `cc/conversation-controller`, extending Phase 4 (`a7185ae1c`).
This phase adds meaning-preserving question planning to the existing query
service. The joined Find interface remains Phase 6; release qualification and
deployment remain Phase 7. No live laboratory records or running lanes were
changed to qualify this work.

## One read path

`POST /api/search/graph/plan` accepts the version-2 question request in
`schema/query/natural-language-query.schema.yaml`. A request supplies either
original question text or a structured version-2 query, with optional workspace
scope, selected record identities, exact source descriptors and IANA time zone.
Actor, policy and current clock are server-owned; client overrides are rejected.

The result is `ready`, `clarification`, `unsupported` or `unavailable`. Ready
questions execute immediately through the existing `QueryGateway`, unless the
caller explicitly requests `execute: false` for inspection. Results include the
compiled query, deterministic explanation, resolutions and normal binding-table
result/coverage. No plan Accept/Reject card, signature, scientific Save, engine
submission or Git publication is introduced.

The existing MCP `lab.query` / native `lab_query` tools accept the same question
request as well as their original direct structured-query contract. Capability
discovery advertises the planning schemas, installed offline forms, default time
zone, repair limit and whether a model is configured. The authenticated browser
client adds `planGraphQuestion`; it supplies the browser's time zone unless the
caller specifies one and accepts cancellation through the shared request client.

Unversioned callers retain strictly recognized legacy well-treatment and channel
questions. Unknown or partially recognized legacy questions now fail explicitly;
the former generic well fallback and guessed free-text identities are removed.

## Meaning belongs to the installed policy

`config/agent/question-planner.yaml` declares supported vocabulary, scientific
relations, scalar predicates, units, calendar expressions, deterministic query
templates and limits. Ajv validates this policy through its own schema. The
planner also checks that its declared kinds, fields and relations exist in the
installed composable catalog. No new scientific vocabulary is invented by a
model response.

Before proposing a query, `QuestionSemantics` extracts independent obligations
and checks that every substantive part of the question is recognized. Quoted
search text and names remain literal values. Unknown clauses produce an
unsupported outcome; partial recognition cannot silently broaden a question.

Supported offline examples include:

- `Find protocols mentioning "solvent front" and show analyses that used them`:
  passage seeds joined to the recorded `used_protocol` relationship.
- `Find protocols mentioning "solvent front" without analyses that used them`:
  correlated nonexistence with normal authorized-coverage semantics.
- `Find analyses using this protocol`: resolve the authorized selected protocol,
  or ask which record is meant. A quoted title is usable only if unambiguous in
  the permitted scope; explicit IDs are never guessed from similar titles.
- `Count distinct successful integrations by experiment`: group by experiment
  identity and count integration identities, rather than duplicated evidence rows.
- `Find integrations with peak width greater than 12 s`: preserve the declared
  quantity and operator. Unsupported units are refused, not converted silently.
- `Find reports saved last Tuesday`: resolve the interval using the actual
  server clock and requested IANA zone. “Last weekday” is strictly previous;
  civil-day boundaries preserve daylight-saving changes, including 25-hour days.
- `Find earlier protocol version`: requires a supplied exact saved source;
  missing versions never become current-head lookups. Questions about the
  protocol version used by an explicit action use the action-bound reader.
- `Find integrations compared with standard GCSTD-…` and `Find integrations
  that inherited settings from standard GCSTD-…`: use their separate declared
  relationships. A missing recorded inheritance remains a source/coverage gap;
  equal settings or a comparison do not supply it.

The independent `QuestionFidelity` check compares the compiled proposal with
the obligations. It checks identities, required versus optional matches,
relations, negative branches, text seeds, scalar filters, quantity units and
values, resolved time bounds, identity-based grouping/counting, scope and exact
source/action selectors. Lost meaning is refused; technical repair cannot
change it. Explanations are generated from the executed query, never accepted
from model prose.

## Configured model and bounded repair

Server AI initialization installs the actual configured inference client and
model into `NLPlanner`, using existing activity tracking. Runtime reset removes
that provider. Recognized deterministic forms and direct structured queries
continue working without inference.

For recognized combinations outside the offline templates, the model receives
the question, obligations, installed catalog, server resolutions and bounded
authorized selection/resolved-record metadata. It receives no raw document
bodies, numeric chromatograms, sequence bodies, actor override, writer tool or
execution bridge. Text and metadata labels are explicitly untrusted data.

The installed limits allow at most two model calls, 30 seconds of planning,
8,000 question characters, 200 metadata records, 128 KiB per serialized model
envelope/response and 5,000 output tokens. Ajv and the composable compiler check
every candidate. Only technical JSON/schema/compiler diagnostics permit a
repair call; the original obligations remain unchanged. Invalid exhausted
responses, provider failure, cancellation and deadlines return unavailable with
no broader substitute query. Cancellation stops planning/result delivery and
execution; the existing inference client's transport does not expose an upstream
abort parameter, so an already submitted completion can finish independently.

Current source generation, actor permissions and transport/component admission
are rechecked after model work, before execution and before returning captured
results or clarifications. An access change withholds resolved identities as
well as rows. Selected IDs and collection scopes use the same authorized source
and collection owners as direct queries.

## Private provenance, not scientific approval

The existing action provenance owner captures the original API question as
`CapturedRequest.intent.values.text`, preserving its true API origin. It does
not masquerade as a chat message or weaken the canonical rule that nonchat
requests cannot contain chat content.

An optional bounded `plans` history records outcomes, actual queries and identity/
time resolutions without copying result rows. Query execution continues to
record proofs and coverage through its established capture path. Native tool
citations attach to the parent discussion through existing retrieval capture.
Planning is declared an actor-private operation; journal flush cannot publish
these reads as new scientific records. Historical access rechecks proof sources,
resolved identities and clarification candidates before returning plan details.

The transaction inventory identifies the two installed-policy/schema filesystem
reads under their precise owner. There are no new canonical scientific writers.

## Qualification and limits

Tests use disposable Git records with real schema validation, source revisions,
authorization policies, private journals, shared graph readers and actual HTTP,
MCP SDK and native discussion tool invocation. Adversarial provider fixtures
exercise missing clauses, identities, relations, negation, distinct aggregates,
units, optional requests and time bounds. Additional checks cover DST, exact
versions after edits, ambiguous and selected identities, injected source text,
bounded repairs, provider failure/deadline/cancellation, revocation during model
work and historical candidate suppression. The actual configured HTTP inference
client is exercised against a local synthetic completion provider, not a live
model quality benchmark.

Validation completed:

- Server graph-query, retrieval and provenance suites, native source discussions,
  graph HTTP handlers, JSON-LD projector and portable/provenance contracts:
  **36 suites, 283 tests passed**. This includes the actual GC integration/review/
  Save provenance regression over disposable records.
- Final planner, legacy compatibility and provenance-contract rerun after the
  last meaning guards: **3 suites, 75 tests passed**, including 17 question tests.
- Browser authenticated graph/question client, API errors and contextual history:
  **4 suites, 21 tests passed**.
- Transaction inventory `--check` and `git diff --check` passed. Inventory:
  2,015 scanned production files; two additional installed-policy reads and no
  additional canonical writer sites.
- Server type checking still reports the six existing Fastify multipart
  declaration errors in `AIHandlers`, `AiIngestionHandlers`,
  `ExtractProtocolHandler` and `sequenceRoutes`. Browser type checking still
  reports the ten existing form/widget/dependency declaration errors in
  `SchemaRecordForm`, `RefCombobox` and record-creation/widget tests. Neither
  check reports an error in the Phase 5 files. A repository-wide green build is
  not claimed.

This is a qualified question grammar, not unrestricted natural-language semantic
search. Models can compose recognized obligations; they cannot make an unknown
biological clause understood by asserting that it was covered. Arbitrary Boolean
phrasing, unadmitted fields, unsupported units and missing source relationships
remain explicit limitations. The full structured language remains available for
queries outside these forms. Derived indexes, source coverage and actual native
facts retain all Phase 3/4 limits. The new Find interface and browser interaction
qualification are intentionally still pending their planned phases.
