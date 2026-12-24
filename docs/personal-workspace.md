# My workspace

Open `/workspace` from the bell or the new tab launcher. Home resumes an existing tab first. With no tabs to resume, Home opens My workspace.

- **Jobs** shows discovery and extraction progress. Expand a job to see source passages, its parent or child jobs, and the source document. Pause, resume, cancel or retry discovery and protocol jobs here. Product intake reports progress through its original operator and retains its own retry controls.
- **Notifications** lists the latest 100 notices. Mark all read acknowledges notices through the latest ID loaded, including older notices. Later arrivals stay unread.
- **Intake** connects document uploads with their saved sources, mining jobs and personal records that link back through `sourceRecordId`.
- **Records** lists readable scientific records attributed to you by creator metadata or direct ownership.
- **Mine** queues a saved document for selected categories. Existing library documents are left alone until requested. In chat, ask for your jobs, notifications, records or intake history. The assistant has read-only access through `inspect_workspace`.

## Processing policy

New file and web uploads default to automatic discovery. Choose Reference only to retain searchable text without scheduling discovery. Discovery scans text in chunks and keeps up to 100 provisional passages with page numbers. Material, formulation and instrument findings are text matches for review. No scientific records are approved or created by discovery.

Automatic protocol extraction requires a protocol signal, at most 12 pages and 16,000 characters of extracted text. Explicit mining with Protocol selected raises those limits to 50 pages and 60,000 characters. Larger documents still receive passage discovery. A completed protocol candidate can be reused during workbench drafting for the same user, document revision, extractor version and model. Normal validation and review still apply.

## Operations

The API worker shares the document intake database at `var/document-intake/jobs.sqlite` under the workspace root. Back it up with a SQLite-aware backup process. The database contains personal notices, job history, source excerpts and candidate data. Use one API worker per workspace.

Chat interrupts background model work. The worker waits for 15 seconds of idle time before trying again. A model extraction starts over after interruption. Document discovery resumes from its last committed checkpoint. On startup, jobs claimed by a dead process are requeued. Interrupted product operations are marked failed for manual review to avoid replaying side effects.

## Local model diagnostics

With live output enabled for a local Qwen profile, chat shows the model's emitted output for source extraction and drafting above the reply. Each call is labeled by turn, stage and attempt. The text stays in the connected browser until the next request. If the provider sends no reasoning, the trace says so. A reused candidate or cached draft has no new model call.

For protocol jobs, open **Jobs**, expand the extraction job and choose **Model diagnostics**. Product intake exposes the same control on its job row. You can scroll back, select text or copy the whole stream. Requests are visible only to configured prompt inspectors. Treat the trace and prompt as private lab data.

The API keeps background traces separately in memory, with up to 24 recent job entries plus any additional active work. Completed entries expire after 20 minutes and can be evicted sooner under load. A restart clears these diagnostics. Job history and results survive. A retry within the retention period appends a labeled attempt. Access requires the same user and continued access to the source. The model output is diagnostic evidence only and does not establish scientific facts.

PolyStrata can hold every token until a JSON object is complete. For observed local Qwen text extractions and drafts, the client requests one JSON object in the instructions and streams ordinary text. The application parses the completed response and runs its existing validation before use. Strict JSON Schema requests keep their original wire format.
