# Gather Google Mail connector

**Status** — Desktop OAuth authorization verified on January 1, 2027. The live service reported a connected mailbox, polling unpaused, and custody pending. This verifies Google authorization. A new attachment after acceptance is the separate ingestion test.

## Connecting another lab

CL supports one mailbox per workspace root. A second lab can run alongside the first. Leave the first connection in place and open Settings on the second lab's server. Verify the active repository and signed-in CL identity before uploading credentials.

| Situation | What the second lab needs |
| --- | --- |
| Same Google Workspace organization, same trusted operator, different mailbox | Reuse the Desktop OAuth client JSON if organizational policy permits. Sign in with the second mailbox and configure its own routing and custody. |
| Different Workspace organization using its own Internal app | Create a Google Cloud project and Desktop OAuth client in that organization or use an existing approved one there. The first organization's Internal app cannot authorize the second organization's users. |
| Same mailbox and same Cloud project in two installations | Avoid this for independent labs. Both installations can read that mailbox and process overlapping messages. Disconnecting either can invalidate the other's authorization, even with different client IDs. |
| Independent administration or revocation required | Give each lab a dedicated mailbox, separate Cloud project, separate CL data directory and distinct workspace root. |

The JSON identifies an OAuth client. Each mailbox owner separately authorizes access. No Google API key is needed. A [Google Internal audience](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) follows the Workspace or Cloud Identity organization. An email domain alone does not establish membership.

CL derives the connector directory from the resolved workspace root path. Changing a Git remote, branch or display name in the same directory does **not** isolate credentials. Never repurpose a connected worktree for another lab. Use separate service accounts at the OS level when administrators must be isolated. On one host, run Google sign-ins sequentially because the temporary callback listener uses a fixed port.

## Reproducing the successful connection

The example uses Chromium on laptop `bobbert`, the CL backend on `computable`, and the private CL web interface on port 5223. Substitute the actual host and mailbox for another installation.

1. Sign into CL with a named lab administrator account. See [first administrator setup](../docs/initial-lab-admin.md). A project role, a lifecycle-specific admin grant or selecting a user in the account switcher is insufficient.
2. Choose a dedicated primary Gmail mailbox that can sign in. The [Gmail read-only scope](https://developers.google.com/workspace/gmail/api/auth/scopes) covers the whole mailbox. Sender rules filter intake after authorization.
3. If creating a client, [enable Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) in an organization-owned project. Configure Google Auth Platform with the app name Computable Lab, monitored support and developer contacts, an Internal audience and `https://www.googleapis.com/auth/gmail.readonly`. The logo can be skipped. Create a [Desktop app](https://developers.google.com/workspace/guides/create-credentials) OAuth client. Download its JSON to the laptop. CL expects the `installed` format. A Web application client will fail validation.
4. On **the computer running Chromium**, start the tunnel from a local terminal. Keep it running through consent.

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:42813:127.0.0.1:42813 brad@computable
```

5. Open **Settings → Connectors → Google Mail** on the appropriate CL instance over a trusted private connection or HTTPS. The working instance uses [Google Mail settings](http://computable:5223/settings#google-mail). Enter the primary mailbox, select the JSON directly from the laptop, and add an exact sender address, CL custodian ID and optional project. Choose the needed file types and polling interval. The default is two minutes.
6. Click **Connect Google Mail**, then **Sign in with Google**. Select the configured mailbox and click **Allow** within five minutes. Wait for the confirmation page and return to CL. The SSH tunnel can now be closed with Ctrl+C. Polling uses outbound HTTPS.
7. Each custodian signs in to CL, reviews their routes and clicks **Accept custody**. Saving settings resets all acceptances. A custodian can stop receiving files without disconnecting the lab.

### Why the tunnel mattered

Google redirects Chromium to `http://127.0.0.1:42813/callback`. That address belongs to the laptop from Chromium's perspective. CL listens on the server's loopback interface only during sign-in. The SSH tunnel joins those two endpoints. Being able to open CL over Tailscale does not forward the callback automatically. See [Google's desktop OAuth flow](https://developers.google.com/identity/protocols/oauth2/native-app).

If Chromium says **connection refused**, check the tunnel on the laptop. While CL is waiting for sign-in, open `http://127.0.0.1:42813/` there. An HTTP 400 response reading **Invalid request.** is the expected reachability check. The bare path has no authorization state. If the listener expired, cancel and restart sign-in. Never paste the callback URL, credentials or tokens into a chat or ticket.

## Acceptance test

Send a fresh, harmless PDF from an allowed address to the connected inbox **after** custody is accepted. Wait one interval or use **Sync now**. Verify the intended custodian sees a Gather batch and the expected file, sender and destination. Check that an unlisted sender produces no batch. For two labs, verify that only the intended lab received the test document.

Only new eligible Inbox messages are processed. An exact sender takes priority over a domain rule. CL checks sender authentication, the custodian's active status and destination permissions. Attachments enter as references. Email does not give the sender a CL identity or authority to approve a purchase or scientific claim.

## Disconnect and recovery

A lab administrator opens Google Mail settings and chooses **Disconnect** beside the mailbox status. CL pauses polling, requests [Google revocation](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke) and removes the local connector file on success. Revocation can affect all clients in that Cloud project for that Google account. Imported records remain. If revocation fails, polling stays paused. Use [Google Account connections](https://myaccount.google.com/connections) to revoke access, then choose **Remove locally** in CL.

The backend stores the refresh token and configuration outside Git in `~/.config/computable-lab/connectors/<workspace-hash>/google-mail.json` with mode 0600. It is plaintext. Protect the server account and backups. Never copy this file between labs. Operational mail receipts live in the local jobs database. Back it up separately from Git.

See [Gather mail operations](../scripts/gather-mail/README.md) for filtering, retries and history expiry. Implementation entry points are [Settings](../app/src/shell/settings/GoogleMailSection.tsx), [connector](../server/src/workspace/GoogleMail.ts), [workspace binding](../server/src/api/routes/document-library.ts) and [MIME parser](../scripts/gather_mail.py).
