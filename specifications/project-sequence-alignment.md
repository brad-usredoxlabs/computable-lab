# Project sequence alignment — first DNA journey slice

The journey starts at focused DNA ingestion: upload/paste a multi-record FASTA
file or fetch accessions through the existing biological source connector, review
the actual bases, and explicitly import the selected sequences into the project.
Batch ingestion compiles through FormDraftService and never partly imports an
invalid batch. Existing project references remain available in the next step.
The scientist can then ask to align the project's 16S sequences, review the exact
selection, accept a named collection, run the existing MAFFT adapter, and reopen
the saved alignment. [Slice 2](oligo-placement.md) adds reviewed primer/probe
placement in both orientations against this fixed backbone.

Project membership is explicit `links.studyId` on sequence and collection records.
Unfiled sequences and other projects are never silently included. Marker matching
is a suggestion based on the fields and expressions declared in
`config/sequence-analysis/alignment.yaml`; it is not a biological assertion. The
review exposes every project sequence and permits corrections. Oligo references
are excluded from the suggested reference set. Missing project, missing inputs,
and missing engine are visible states, never invented data.

The focused alignment surface keeps the application-owned conversation anchored.
AI navigation uses the existing workspace compiler and reviewed page invocation.
Collection edits use the existing FormDraftService with a registered collection
adapter: compile stages ordinary SequenceService writes, shows actual names and
lengths, and persists nothing canonical. Accept checks actor, permissions and all
source hashes again, then commits exactly the reviewed immutable member revisions.
Reject and edits do not run MAFFT. Duplicate acceptance reuses the draft receipt.

MAFFT has a separate explicit Run action against the saved immutable collection
and a configured, verified endpoint. Its existing analysis revision, frozen run,
engine provenance, output artifacts and coordinate maps remain authoritative.
The collection is saved before execution; missing engines and failures retain it.
An uncertain execution retry reuses its request ID. A confirmed failed run requires
an explicitly requested new attempt. Loading a URL never submits a write or reruns
an engine.

Collection and run URLs restore names, immutable selection, project context and
alignment from server records after reload. Previously saved runs can be reopened.
The result viewer exposes row labels, pinned revision IDs, aligned residues and
coordinate maps. The UI reports stale or inaccessible sources rather than silently
expanding or changing the selection.

Acceptance evidence: a real MAFFT run on a disposable project, aligned ungapped
residues equal to the selected sources, saved collection/run/artifact references,
reload without writes, and usable phone review controls alongside persistent chat.

Conversation Controller adoption is implemented by CC-10. See
`test-prompts/conversation-controller-cc10-20261121.md` for native lifecycle,
real-engine browser evidence, recovery, deployment scope and remaining source gaps.
