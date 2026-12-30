# Pi-Lab browser implementation plan

Based on the [accepted pilot](HANDOFF.md) at `bc82c7db1` on `pi-lab/web`. Each numbered change can be reviewed separately. Changes 1–3 prove a save. Changes 4–5 finish the first scientist-facing milestone. Later work can ship independently.

**Milestone demo** — From a project, ask Pi for a material, inspect the identity and provenance, defer review, reload, explicitly approve, and open the exact saved record. Verify the revision against CL. Repeat with a lost response and show that only one record exists.

Keep the existing shell and Classic switch. Pi chooses tools freely. CL owns authorization, revisions, review policy, writes and receipts. Keep the same extension for CLI and web. Preserve explicit planning via CompositionService and scientific guidance in the shared principles.

## 1. Establish the browser regression first

- Add `app/e2e/pi-lab-material.spec.ts` and a disposable signed-in workspace fixture. Isolate the data, sessions and Git remote. Fail setup if the target is not the test workspace. Use two actors with different access.
- Script the model responses and fixture ontology provider in the test harness. Exercise the real extension, worker, dialog routes and CL write path. Resolve the anchor at runtime from the current search. Keep a separate opt-in live Qwen smoke test with public terms and no vendor search.
- Check existing records first. Use clofibrate when absent, otherwise use a fresh fixture with its own exact ontology match. Assert the selected identity and source on the proposal. Exclude supplier products.
- Type “Approved”. Check the proposal list and independently query CL for records. Open Review, inspect the writes, reload during review, choose Keep pending and check again. Reopen, choose Approve and save, then confirm the final dialog.
- Capture the current result and identify the first failing assertion. Keep failing expectations with their fixes before merging. Compare CLI and web on identity, provenance, proposed writes, decision and saved revision, allowing different tool sequences.

**Pass when** both pending checkpoints show zero new records, and explicit approval creates exactly one record independently readable by ID. A saved record can still have curation status `proposed`.

## 2. Carry verified receipts to the sidebar

- Trace the real material decision response from `pi-lab/client.js` through `review.js`. Reuse the normalization in `closeProposal`. The current `index.js` show helper formats values and `web/worker.mjs` forwards custom content as text.
- Preserve CLI output. Attach structured decision details to the extension event, including request key, outcome, record kind, ID and saved revision where available. Validate the event in the worker and `routes.mjs`, associate it with the active review and turn, and expose it through existing polling. Keep ordinary tool output inspectable.
- Render a receipt in `PiChatPane.tsx`. Distinguish committed, reused, discarded and unconfirmed outcomes. Never infer a save from prose, a tool preview or a malformed event. Read the record and history through authorized CL contracts and compare ID, revision, identity and provenance. Distinguish a confirmed commit with unavailable readback from an unconfirmed decision.

**Pass when** a fabricated assistant success message yields no receipt, a reload retains the live worker’s result, and the real receipt matches independent readback.

## 3. Make ambiguous saves recoverable

- Test two rapid clicks, a consumed dialog ID, a second tab and a second actor. Disable controls in flight and enforce one decision per live actor/session/tab/dialog on the server. Check CL’s existing review and request-key guarantees before adding any new retry logic.
- Drop the browser response after commit, then separately interrupt the worker’s receipt delivery. Refresh live state and reconcile by the original request key against authorized CL review state. Check what survives worker loss. Proposal rows assembled from Pi session entries alone cannot prove a durable commit.
- If a durable lookup is missing, add the smallest authorized lookup to CL’s existing review service and share it across clients. Until resolved, show an uncertain outcome and block blind resubmission. If still pending, require fresh explicit review. Never replay approval.

**Pass when** both loss cases resolve to the same committed ID and revision for their respective test runs, each run creates one record, and stale or unauthorized requests disclose no protected data and make no change.

## 4. Bind turns to a project and material

- Pass a typed selection from the owning page through AppShell and HarnessChatPane into the Pi sidebar. Include project ID and optional record kind, ID and revision. Display the current selection and snapshot it when sending each turn.
- Resolve access, project membership where applicable, and canonical values server-side. Send only the minimum authorized context to Pi. Exclude credentials, unsaved edits and page contents. Clear inaccessible selections. Recheck revisions before a decision and invalidate stale reviews.

**Pass when** switching projects mid-turn leaves the response attached to its starting context, a forged selection exposes nothing, and a conflicting edit requires fresh review.

## 5. Open the saved material

- Enable **Open material** from a verified typed reference. Use the registered destination, access checks and existing material viewer. Preserve the chat and honor dirty-editor navigation guards. Reject arbitrary URLs and unknown kinds.
- Verify the opened ID and revision. If the record advanced, identify the saved revision separately from the current one and offer history where available. Offer an authorized handoff when a required viewer is unavailable.

**Pass when** the milestone demo succeeds over Tailscale HTTP, canceling navigation preserves edits, and revoked access prevents opening the record.

## Follow-on changes

6. **Extend native integration.** Cover project records, then protocol steps. Test required viewers, source revisions, ordered work and checkpoints in the native workspace. Pi explains and requests registered actions. Keep progress and ordering in the protocol workspace.
7. **Recover conversations.** Evaluate `server/src/ai-threads/AiThreadStore.ts` for project ownership, user isolation, tab binding, retention, snapshot rotation and Pi event compatibility. Document gaps before choosing storage. Start with authorized messages, tool summaries and typed references. Define retention and redaction before storing raw output. Reauthorize on resume, refresh CL proposals and require new decisions. Test API restart, idle expiry, sign-out, two tabs, permission loss and unknown thread IDs.
8. **Assess Classic coverage.** Record owner, disposition and browser acceptance test for source intake, linked evidence, explicit planning, native reviews and ongoing tasks. Keep the toggle until owners agree on coverage. Audit remaining callers before removing orchestration.

## Verification and rollout

Run the [focused Pi and Classic suites](HANDOFF.md#repeat-the-focused-checks) at baseline and after changes. Add scoped TypeScript checks, affected CL service tests and the deterministic Playwright spec to CI. Track the architecture handoff’s seven pre-existing shorthand chat failures separately after confirming the baseline. Keep live Qwen outside deterministic CI.

Use the isolated 5228 preview with the API on loopback 3228. Leave 5223 untouched. Keep keys, logs, data and launchers outside Git. Before rollout reconcile integration main in this worktree, rerun both suites and the browser demo, exercise concurrent sessions and the six-worker limit, and review production authentication and hosting. Deploy one integrated build through the existing process. Leave preview data behind. Verify rollback with both `CL_PI_WEB` and `VITE_PI_WEB` disabled and Classic available.
