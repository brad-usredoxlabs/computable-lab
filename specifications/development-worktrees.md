# Parallel coding worktrees

Updated 2026-11-22 after merging GC simplification and CC-10.

| Worktree | Branch | Running app |
| --- | --- | --- |
| `/home/brad/Projects/computable-lab-integration` | `main` | :5174 / API :3001 |
| `/home/brad/Projects/computable-lab-cc` | `cc/conversation-controller` | :5192 / API :3192 |

Both branches share integration commit `6c763c163`. The preceding checkpoints
`e88049d07` and `9fdb44c8c` preserve the two original sets of uncommitted work.
Additional patch/untracked-file backups are outside the repository at
`~/.local/state/computable-integration-20261122`.

Code integration does not merge runtime data: :5174 retains its ordinary data
and :5192 retains its isolated CC data and service configuration. Never copy one
runtime's records over the other. Source parity is separate from data parity.

Continue coding independently on these two branches. Commit a completed slice
in its owning worktree, merge that branch into the other when ready, resolve
overlapping scientific/UI changes together, and run the affected native and
controller checks. Do not reset either branch or move a branch checked out in
another worktree. The older journeys/lane-1/lane-2 worktrees remain separate.

For the currently managed instances, keep their existing process owners and
ports. The repository's manual `start-app.sh` now restarts only its selected port
pair by default (`-p 5192` selects the CC pair); stopping every known pair requires
the explicit `-a` option. This prevents a normal restart in one coding tree from
stopping the other. The script is not needed to restart a systemd-managed stack.

The integration API loads code and schemas at startup; its current service does
not watch source files. Restart only that backend after a code/schema merge.
The :5192 API watches TypeScript, but a schema-only change can still require a
targeted restart. Verify the updated task declaration before browser testing.

## Scientific acceptance checks (2026-12-25)

Run `npm ci` in a fresh worktree and `npm run test:scientific-contracts` from the root. The check creates the ignored server schema link when missing. The [principles](computable-lab-principles.md#engineering-acceptance-checks) describe the evidence for each change. Include focused tests for behavior beyond this baseline.

The local Pi fleet supervisor adds this command to new tasks in worktrees that declare it in the package scripts or principles. Existing task receipts retain their original verification plan. Each repair reruns the checks before independent review. Code reviewers and, for tasks with a browser URL, browser reviewers must supply evidence or explain inapplicability for all four criteria. The orchestrator evaluates the evidence. The fleet implementation lives separately in `qwen4-pi-fleet`.

The GitHub workflow runs the baseline on pull requests, merge groups and main pushes. Repository rules determine whether GitHub requires a passing check to merge.
