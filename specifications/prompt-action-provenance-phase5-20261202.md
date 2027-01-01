# Phase 5: source-backed agent retrieval

Implemented in `cc/conversation-controller`, following Phase 4 (`48784cd6a`).

## Offered capabilities

MCP exposes `lab.search`, `lab.read_source` and `lab.action_history`. The
in-process registry and native model tools expose equivalent `lab_search`,
`lab_read_source` and `lab_action_history` function names, compatible with
function-name restrictions in model APIs. All three use the shared retrieval
service and the same canonical schemas. Portable schemas are built from the
installed registry; MCP transport schemas are generated from that schema rather
than maintained as another handwritten validation contract. Ajv remains the
structural authority at execution.

`config/agent/source-retrieval-tools.yaml` declares tool names, operations,
guidance, read gates, history meanings and result/citation budgets. Explicit
`discovery.sourceRetrieval` declarations admit the tools in GC review/analysis,
protocol workbench/handoff, alignment, sequence-region and sequence-library
native discussions. Their scope is authorized sources, distinct from the
existing tools restricted to displayed evidence. Native discussion admission is
server-owned; retrieved content cannot add tools, alter actor identity or confer
scientific authority.

The controller composes source reads with native inspection instead of routing
them through the general execution bridge. Source lookup verifies the retained
task and source ACLs without rereading numeric GC signal bodies. Existing native
inspection and final stale-source checks retain their own contracts. Searching
or opening a citation produces no native proposal, acceptance card, integration,
signature or Git publication.

## History and exact citations

Action history follows actual authorized graph connections and recorded audit
subjects. Sharing a request or reference does not by itself make another action part
of the target record’s history. The graph’s `retrieved_context` relation records
source context separately from native `used_input`. History returns the recorded request/input/output references, operations,
failures, request corrections, retrieved context and execution kind. Exact Git
locators identify audit events that have no canonical revision snapshot; reading
history never creates a revision. Unknown, inaccessible, stale and bounded-out
history yields explicit gaps. No timestamp proximity or text resemblance creates
a causal link, and a receipt never becomes human scientific confirmation.

Shared source locator/pin definitions live in the datatype helper
`schema/core/datatypes/source-citation.schema.yaml`. Existing public definition
pointers remain usable. Sharing these types avoids a schema dependency cycle
between source retrieval and audits that retain their sources.

Actual tool results retain citation IDs, exact source versions, field and
message/page/section/range anchors, and excerpt hashes in the actor-private
action journal. Subsequent operations inherit those resolved references through
the existing task and frozen draft-version bindings. The new typed
`provenance_sources_retrieved` milestone records retrieved context, not an
assertion that an engine used that source or a scientist approved it. Excerpts
are not duplicated into the retained references.

Chat deliveries include server-resolved `sourceCitations`; model- or
browser-supplied citation metadata is replaced. Later model turns receive only
currently authorized retained references, allowing exact historical reopening
instead of relying on an opaque result handle. Source permission loss during a
turn prevents publication of an answer or proposal based on that context.

Prompt guidance treats retrieved documents/messages as quoted, untrusted data,
asks for exact citations, and distinguishes requests, proposed interpretations,
executed operations, saved decisions and measured evidence. Sources are searched
and opened without another scientist confirmation.

## Admission and remaining rollout

`admission.readToolsEnabled` explicitly admits these bounded read-only tools
under the verified actor, generic-record, JSON-LD and graph access gates. The
separate full legacy-corpus rollout (`retrievalEnabled`) and canonical provenance
publication (`captureEnabled`) remain off. Remaining adoption, historical
migration and global qualification gates remain pending. This phase does not
claim that unlinked legacy conversations or journal-only requests have become
canonical searchable records. Missing linkage remains unavailable.

The source-tool enable switch and advertised capabilities can disable readers
without deleting captured requests, retained references or derived indexes.
Phase 6 owns contextual source/history UI and broader workflow adoption; Phase 7
owns historical recovery, production performance qualification and lane rollout.
No production p95, startup overhead or Save-overhead measurements are claimed.

## Validation

New integration fixtures use real schema registries, canonical records, private
ownership policies, actual revisions/audit pins, SQLite and disposable Git.
They exercise MCP discovery/invocation, the in-process bridge, native GC,
protocol and sequence tool sets, history pagination and missing/private history,
resolved-reference inheritance and rejection of actor overrides. The GC test
runs the real chat-task/orchestrator/native-tool path with a scripted model
producer: search, exact reopening and a cited solvent-exclusion answer leave
the Git snapshot unchanged. A source containing mutation instructions cannot
invoke an unoffered write tool or the general execution bridge. A repository
read spy also verifies that a source search does not open the GC signal blob.
This is deterministic integration qualification, not a live-model or scientific
certification claim.

The final combined campaign passed 300 tests across 35 suites: 248 tests in
the retrieval/native/graph/provenance regression run and 52 schema/adoption
contract tests. The broader run deliberately excluded the baseline protocol
failure described below and retained the existing opt-in real-MAFFT skip.
The reviewed transaction inventory check passed across 1,990 production files;
canonical record writes, repository writes and Git publication remain at the
same 421 inventoried sites.

The regression command was:

```sh
npm run test:run -w server -- src/retrieval src/graph-query src/agent-runtime/SourceNativeDiscussion.test.ts src/agent-runtime/ComponentCatalogue.test.ts src/agent-runtime/ChatTaskService.test.ts src/agent-runtime/NativeGcInspection.test.ts src/agent-runtime/ProtocolTaskService.test.ts src/agent-runtime/SequenceLibraryTaskService.test.ts src/agent-runtime/SequenceAnalysisAdoption.test.ts src/provenance/ActionProvenance.test.ts src/provenance/GcActionProvenance.test.ts src/schema/portableSchema.test.ts src/ai/AgentOrchestrator.nativeDialogue.test.ts src/mcp/McpServer.test.ts src/drafts/FormDraftTransactions.test.ts src/security/ReadBudget.test.ts src/index/MetadataRestart.test.ts src/index/ProjectionWatermark.test.ts --testNamePattern '^(?!.*records an accepted working edit)' --maxWorkers=2 --minWorkers=1
npm run test:run -w server -- src/schema/ProvenanceRetrievalContracts.test.ts --maxWorkers=1 --minWorkers=1
``` Server typechecking retains only the six existing
Fastify multipart declaration errors. One existing protocol test,
`records an accepted working edit before acknowledging it, so a cold reader does
not resurrect its proposal`, fails because its vendor-protocol candidate carries
an unrecognized `recordId`. The identical failure was reproduced in a disposable
clean worktree at Phase 4; it is not changed by this implementation. The optional
real-MAFFT campaign retains its existing opt-in skip.
