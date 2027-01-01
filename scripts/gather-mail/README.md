# Gather by email

Send an attachment from an approved account to a dedicated mailbox. The worker on computable connects outbound over IMAP with TLS, checks the sender and uploads eligible attachments to the existing Gather API. You can use this from a phone without exposing CL to the internet.

## Before enabling

Use a dedicated mailbox or a restricted folder. The initial scan includes existing mail in that folder, in UID order. The connector never deletes mail or marks it read. It accepts IMAP over TLS on port 993 with password or app-password login. It does not provision addresses or implement OAuth.

Use a receiving provider that strips forged Authentication-Results headers for its own authentication service. Set `authserv` to the exact trusted identifier in a message delivered directly by that provider. The worker requires one matching header, DMARC pass for the From domain, a passing DKIM signature for the same domain, and a single allowlisted From address. Domain authentication relies on the sender's provider to enforce mailbox identity. Keep the sender list small and use providers you trust. Forwarded or unusually formatted messages can be rejected. See [RFC 8601](https://www.rfc-editor.org/rfc/rfc8601.html) for the mail trust boundary.

## Configure on computable

The user service and timer templates assume a checkout in `~/Projects/computable-lab-integration`. Adjust ExecStart for a different path. Use a CL account with only the required permissions. All senders in one configuration submit under that account. A sender maps to a CL project ID or null for unassigned intake. Use lowercase sender addresses. Keep passwords and session tokens out of chat and version control.

From the checkout root, create the private file once.

```bash
mkdir -p ~/.config/pi-lab
test -e ~/.config/pi-lab/gather-mail.json || install -m 600 scripts/gather-mail/example.json ~/.config/pi-lab/gather-mail.json
${EDITOR:-nano} ~/.config/pi-lab/gather-mail.json
```

Fill in the IMAP host and credentials, folder, trusted authentication service, sender mapping, CL actor ID and CL session token. The worker checks the identity returned by /me before reading mail. Replace expired credentials locally.

Install the units if needed, send one test attachment and check the first run.

```bash
install -m 644 scripts/gather-mail/cl-gather-mail.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user start cl-gather-mail.service
journalctl --user -u cl-gather-mail.service -n 12
```

Check the batch in Gather. Enable the two-minute timer with `systemctl --user enable --now cl-gather-mail.timer`. Stop it with `systemctl --user disable --now cl-gather-mail.timer`.

## Behavior and recovery

* The worker processes up to 30 messages per pass. It accepts named PDF, TXT, CSV, TSV, FA, FAA, FNA and FASTA attachments. The limit is 32 MiB for the entire encoded message and 24 distinct files. It ignores archives, embedded messages, links and instructions in the message body. Subjects and body text stay out of CL. Gather saves attachments as references and skips automatic AI advice.
* Identical sets of file bytes from the same sender for the same actor and project share a batch. A retry resumes pending uploads. The cursor in `~/.local/state/pi-lab/gather-mail.json` advances after transfer or permanent rejection. Connection failures leave the UID available for retry. Skipped mail remains in the mailbox. After correcting sender settings, resend a skipped message.
* A PDF can fill an existing private DOI record when the first page contains an abstract, one distinct DOI and the stored title, and the record has an abstract with no PDF. Other files use ordinary classification. Check the Library for separately ingested scans or ambiguous papers. Imported text is untrusted. CL records the email channel, not the sender's identity as scientific evidence.
* Duplicate detection covers an entire batch. For a failed extraction, use the Gather receipt. Test the worker locally with `python3 -B scripts/test_gather_mail.py`.
