# Conversation-owned chat entry — slice 3

The shared controller owns an instruction before its compiler/orchestrator runs.
An authenticated chat turn with an existing thread binding creates a durable
request containing its verbatim prompt, original editor context, surface, origin
and readable source revisions. Opening a material interaction must reuse that
task, rather than cancel it and create another copy of the instruction.

The server records the terminal response and publishes it to the same thread
before emitting Done. A dropped stream cannot lose a finished response. Duplicate
requests with the same message identity serialize and reuse the saved response;
different input with that identity is refused. A later request supersedes an older
idle request; late output cannot become its current proposal. An incomplete native
save must finish before another request can replace it.

The task identifier travels in the live stream and the shared controller retains
it on the origin route. Cold attachment to the existing thread discovers the
active task even when the URL has no task query. The first adopted restoration
paths remain material clarification and native event previews. Other adapters
continue to use their existing review surfaces; this slice does not claim their
unsaved forms are durable. Restoring a response never reruns inference or accepts
scientific changes. Changed source records block replay of an unapplied proposal.

Request/response metadata is server-owned and unavailable to public task commands.
Turn phases and wire structures belong in YAML. Message delivery has stable
idempotency keys on both client and server. The original prompt and the terminal
assistant reply appear once, including across retries and reloads.

An interrupted compiler remains visibly pending with the original request retained.
No automatic inference retry is authorized by reconnecting. The scientist may send
the request again; the composer must remain usable. Native Apply/Discard settles
the task as before, and plate writes stay behind the existing accept boundary.

Verify ownership before execution, duplicate and conflicting retries, different
actors, late superseded output, restart after response before publication, source
changes, stable task identity through material intake, quiet thread attachment,
single native projection, and phone/desktop reload. Use disposable scientific
fixtures; preserve the existing scientist runs and materials.
