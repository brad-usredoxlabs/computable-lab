# Gather by email

## Google Workspace

See the [Google Mail connector specification](../../specifications/gather-google-mail.md) for second-lab setup, callback troubleshooting and disconnect behavior.

Before connecting, [assign a lab administrator](../../docs/initial-lab-admin.md) and sign in with that personal CL account.

Use a dedicated Gmail mailbox that can sign in. An alias, forwarding destination or Google Group on its own cannot complete this flow. One CL workspace connects to one mailbox. Leave the standalone IMAP timer disabled for that mailbox.

1. As a Workspace administrator, create a dedicated Google Cloud project in your organization. [Enable Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com). Configure Google Auth Platform branding, an **Internal** audience and the read-only Gmail scope `https://www.googleapis.com/auth/gmail.readonly`. Your organization may need to approve this client.
2. Under [Clients](https://console.cloud.google.com/auth/clients), create a **Desktop app** OAuth client and download its JSON. Protect this file. Keep it out of chat, Git and shared lab folders. The [Gmail scope](https://developers.google.com/workspace/gmail/api/auth/scopes) is mailbox-wide. Use a dedicated project because revoking a grant may affect other clients in the same project.
3. Use HTTPS or a private tunnel to access CL. For a remote browser, forward the Google callback port and the CL app from the laptop to the machine running CL. For example, run this on bobbert and leave it open until Google confirms connection.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 42813:127.0.0.1:42813 -L 5223:127.0.0.1:5223 brad@computable
```

4. Sign in to CL as a lab administrator at [Settings → Connectors → Google Mail](http://127.0.0.1:5223/settings#google-mail). A new origin may require a fresh CL login. Supply the mailbox's primary email address and the downloaded file. Add at least one rule. Prefer an exact address. A rule starting with @ accepts every authenticated sender at that domain. Set the CL custodian ID and optionally a project ID. Choose allowed file types and a polling interval.
5. Click **Connect Google Mail**, then **Sign in with Google**. Choose the configured mailbox. The callback listens only on 127.0.0.1 port 42813 for up to five minutes. The browser must reach this port on the CL server. Complete [Google's desktop authorization flow](https://developers.google.com/identity/protocols/oauth2/native-app) before closing the tunnel. Normal polling uses outbound HTTPS.
6. Each designated custodian signs in to CL, opens Google Mail in Settings and chooses **Accept custody**. This accepts all displayed rules for that user and version. Saving settings clears all acceptances. Send a fresh test attachment after acceptance. An administrator can use **Sync now**. The custodian checks Gather and the Library. No browser needs to stay open for polling.

### Permission model

For example, `billing@vendor.example` can route to `USR-buyer` for `STU-supplies`, while `@vendor.example` routes other files to `USR-team`. The exact address takes precedence even when its custodian has yet to accept. Do not use the From header to sign in, infer authorship or approve an action.

- **Control** — Only a session-authenticated administrator configures the mailbox and requests manual synchronization. Automatic polling rechecks the configuring administrator. Submissions use reference intake and skip automatic AI advice. Email cannot approve invoices, change prices, place orders or sign records.
- **Stewardship** — The receiving CL user must be active, accept the rules, and retain write access to any named project. The project is a routing context. The connector grants no sharing rights. Withdrawal stops future submissions and leaves previously queued work intact. Gather shows the sending address on the custodian's authenticated batch receipt. The local jobs database stores message ID, sender, mailbox, matched rule, rule version, configuring account, acceptance time, receipt time and file hashes. Back up that database for delivery history. This is operational provenance, separate from Git record history.
- **Scientific authority** — Sender checks authenticate a sending domain subject to the limitations below. A forwarded paper or vendor document is a source. Its claims, applicability and any proposed transaction require separate evaluation. The original sender of a forwarded message is unverified.

### Operations and limits

The CL process needs Python 3 and the checkout's scripts/gather_mail.py. The parser receives raw email and routing data through a local pipe. It has no Gmail token or CL login. On the API host, client credentials and the refresh token are in a mode-0600 file under `~/.config/computable-lab/connectors/<workspace-hash>/google-mail.json`. The token is stored in plaintext protected by filesystem permissions. Secure the account and backups. The agent can request `lab_gather` with `googleMail` set to `status` or `sync` subject to the same CL checks. It has no connector operation for reading raw mail or changing credentials.

The connector reads one [Gmail history page](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list) per poll and checkpoints each completed change. Only new Inbox messages after acceptance are eligible. Spam, trash, sent messages, drafts, malformed messages, unapproved senders and unsupported files are skipped. The same sender, receiving account, project and set of file bytes reuse a batch. Temporary failures, including lost project permission, hold the cursor for retry. Correct the issue or withdraw the affected rule. If Gmail history expires, reconnect and resend missed files. **Disconnect** pauses polling and attempts Google revocation. If revocation fails, remove access in [Google Account connections](https://myaccount.google.com/connections) before removing local credentials. Disconnection does not erase imported records.

## Standalone IMAP worker


Send an attachment from an approved account to a dedicated mailbox. The worker on computable connects outbound over IMAP with TLS, checks the sender and uploads eligible attachments to the existing Gather API. You can use this from a phone without exposing CL to the internet.

## Before enabling

Use a dedicated mailbox or a restricted folder. The initial scan includes existing mail in that folder, in UID order. The connector never deletes mail or marks it read. It accepts IMAP over TLS on port 993 with password or app-password login. The standalone IMAP worker has no OAuth support. For Gmail use the connector above.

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
