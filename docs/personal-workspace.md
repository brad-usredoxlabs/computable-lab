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
