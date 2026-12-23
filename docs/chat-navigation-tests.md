# Chat navigation regression tests

Run the routing and recovery tests from `app/` with Vitest.

```sh
node node_modules/vitest/vitest.mjs run src/agent/chatNavigation.matrix.test.ts src/agent/chatNavigation.test.ts src/agent/useNavigationContinuation.test.ts src/agent/SessionConversationSync.test.tsx src/event-editor/projects/ProjectWorkspacePage.surfaceChat.test.tsx src/shared/ai/useWorkstateProposalFlow.test.tsx
```

The matrix tests each ordered pair of registered surfaces, including same-pane requests. Each pair runs once with a standalone command and once with a follow-up. These are resolver tests. The source supplies its path and the fixture supplies known context. The expected paths, query fields, and review requirements are maintained independently in the test.

Run the browser suite against a running CL frontend and its matching API. Set `PLAYWRIGHT_BASE_URL` to the frontend address. To use a system Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable.

```sh
node node_modules/@playwright/test/cli.js test chat-navigation.spec.ts --project=chromium --workers=2
```

The browser suite opens a synthetic project on an unbound loopback origin. Keep that origin separate from the upstream frontend. Chromium can finish a session save after Playwright tears down request interception. The teardown test verifies that the session endpoint is unreachable once those handlers are gone.

The suite mocks the project workspace and sequence catalogue. It checks every registered destination for the expected behavior under that project's available context. Some destinations need a target or an approved proposal before they can open. Five scenarios check the outgoing instruction and destination context. Another interrupts thread loading with browser Back and checks that the unsent instruction returns to the composer. Model responses, writes, and review compilation are intercepted. The suite reads the live registry and empty-form projection.

When adding a surface, add its independent expectation to `chatNavigation.matrix.test.ts` and the corresponding behavior to `chat-navigation.spec.ts`. Both suites check the registered IDs for coverage drift.
