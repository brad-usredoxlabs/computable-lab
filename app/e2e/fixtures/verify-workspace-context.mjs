/**
 * verify-workspace-context.mjs — reproducible verification entry point for the
 * workspace-context strip + project navigator + access panel work.
 *
 * Modeled on verify-gc-baseline.mjs. Three evidence legs:
 *
 *  1. DATA + INTEGRATION CONTRACTS (source-text pins):
 *     - config/chat/chat-hosts.yaml parses and still declares the chat doors +
 *       slice vocabulary (the `workspace` slice stays NOT PUBLISHED — chat
 *       grounding rides the bridge's registration, pin 3 of
 *       chatDoorRegistry.contract.test.ts);
 *     - schema/registry/surfaces/surfaces.yaml declares the gc-analysis and
 *       paper-intake surfaces;
 *     - the server routes GET /workspace-context/access AND
 *       /workspace-context/parent are registered + wired;
 *     - the app client exposes getWorkspaceContextAccess + getWorkspaceContextParent;
 *     - M5 INTEGRATION: SurfaceChatBridge consumes the resolved workspace
 *       context (workspaceChatContext) — chat and strip read ONE description;
 *     - M1 INTEGRATION: the GC analysis page and Paper Intake publish their
 *       page-owned identifiers (useRegisterWorkspaceContext call sites);
 *     - M3 gate: the panel opens records/projects through the CANONICAL tab-id
 *       builders (recordEditTabId/projectTabId — no `record-edit:` literals);
 *     - M2 gate: the workspace header renders ONE persistent "where am I"
 *       widget (the strip; the legacy SurfaceIndicator chip is not mounted);
 *     - the Access panel does not read the org aggregate.
 *  2. FOCUSED BEHAVIOUR SUITES (the M1–M5 gates), run through the real
 *     vitest runners (app: resolver/navigator/chat/strip anchors/continuity;
 *     server: WorkspaceContextAccess incl. the parent-scope contract).
 *  3. BROWSER PROOF (M6): the disposable fixture seeder
 *     (seed-workspace-context.mjs) exists and, when a browser-proof summary
 *     is supplied (WORKSPACE_CONTEXT_BROWSER_PROOF=/path/to.json, e.g. the
 *     fleet task's browser-artifacts dir), its recorded workflow legs are
 *     attached to the summary as evidence.
 *
 * Artifacts: default <repo>/artifacts/workspace-context (gitignored);
 * override with WORKSPACE_CONTEXT_ARTIFACT_DIR.
 *
 * Exit code: 0 only when every check and every suite passes.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parse: parseYaml } = require("yaml");

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..", "..");
const ARTIFACT_DIR =
  process.env.WORKSPACE_CONTEXT_ARTIFACT_DIR ??
  resolve(REPO_ROOT, "artifacts", "workspace-context");
mkdirSync(ARTIFACT_DIR, { recursive: true });

const results = {
  startedAt: new Date().toISOString(),
  checks: [],
  suites: [],
};
let failures = 0;
function check(name, condition, detail = "") {
  results.checks.push({ name, ok: Boolean(condition), ...(detail ? { detail } : {}) });
  if (!condition) failures++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

const read = (rel) => readFileSync(resolve(REPO_ROOT, rel), "utf8");

// ---------------------------------------------------------------------------
// 1. Data + integration contracts
// ---------------------------------------------------------------------------
const doors = parseYaml(read("config/chat/chat-hosts.yaml"));
check("chat-door registry parses with hosts", Array.isArray(doors.hosts) && doors.hosts.length >= 6, `${doors.hosts?.length} doors`);
const sliceIds = (doors.slices ?? []).map((s) => s.id);
check("slice vocabulary declares deck/workspace/protocol-selection", ["deck", "workspace", "protocol-selection"].every((id) => sliceIds.includes(id)), sliceIds.join(","));
const workspaceSlice = (doors.slices ?? []).find((s) => s.id === "workspace");
check(
  "the workspace slice stays declared NOT PUBLISHED (chat grounding rides the bridge registration, not a slice)",
  Boolean(workspaceSlice) && /NOT PUBLISHED/.test(workspaceSlice.publisher ?? ""),
);

const surfaces = parseYaml(read("schema/registry/surfaces/surfaces.yaml"));
const surfaceIds = (surfaces.surfaces ?? surfaces ?? []).map?.((s) => s.id) ?? [];
check(
  "surfaces registry declares gc-analysis and paper-intake",
  surfaceIds.includes("gc-analysis") && surfaceIds.includes("paper-intake"),
  surfaceIds.slice(0, 8).join(","),
);

const routesSrc = read("server/src/api/routes.ts");
check("server registers GET /workspace-context/access", routesSrc.includes("'/workspace-context/access'"));
check("server registers GET /workspace-context/parent (the strip's parent question)", routesSrc.includes("'/workspace-context/parent'"));
const serverSrc = read("server/src/server.ts");
check("server wires workspaceContextAccessHandlers", serverSrc.includes("createWorkspaceContextAccessHandlers") && serverSrc.includes("workspaceContextAccessHandlers,"));
const clientSrc = read("app/src/shared/api/client.ts");
check(
  "app client exposes getWorkspaceContextAccess (the Access panel's capability source)",
  clientSrc.includes("getWorkspaceContextAccess") && clientSrc.includes("/workspace-context/access"),
);
check(
  "app client exposes getWorkspaceContextParent (the strip's parent source)",
  clientSrc.includes("getWorkspaceContextParent") && clientSrc.includes("/workspace-context/parent"),
);

const panelSrc = read("app/src/shared/shell/workspaceContext/WorkspaceContextPanel.tsx");
check(
  "the Access panel does NOT read the org aggregate (GET /settings/permissions)",
  !panelSrc.includes("settings/permissions"),
);
check(
  "M3 gate: the panel opens tabs through the CANONICAL id builders (recordEditTabId/projectTabId — no record-edit: literals)",
  panelSrc.includes("recordEditTabId") && panelSrc.includes("projectTabId") && !panelSrc.includes("`record-edit:"),
);

const bridgeSrc = read("app/src/shared/shell/SurfaceChatBridge.tsx");
check(
  "M5 INTEGRATION: SurfaceChatBridge consumes the resolved workspace context (not test-only)",
  bridgeSrc.includes("workspaceContext/WorkspaceContextResolver") && bridgeSrc.includes("workspaceChatIdentifiers"),
);
const gcSrc = read("app/src/run/gc/GcAnalysisPage.tsx");
check(
  "M1 INTEGRATION: the GC analysis page publishes page-owned ids and grounds its chat",
  gcSrc.includes("useRegisterWorkspaceContext") && gcSrc.includes("workspaceChatIdentifiers"),
);
const paperSrc = read("app/src/literature/paper/PaperIntake.tsx");
check(
  "M1 INTEGRATION: Paper Intake publishes page-owned ids (paper + pinned revision + project link)",
  paperSrc.includes("useRegisterWorkspaceContext"),
);
const hostSrc = read("app/src/shared/shell/workspaceContext/WorkspaceContextHost.tsx");
check(
  "the strip host wires the SERVER parent resolver (authorized parents, not visit history)",
  hostSrc.includes("workspaceParentResolver"),
);

const appShellSrc = read("app/src/shared/shell/AppShell.tsx");
const surfaceSlot = appShellSrc.slice(appShellSrc.indexOf("topbar__surface"));
check(
  "M2 gate: the workspace header renders ONE persistent widget (the strip; no legacy SurfaceIndicator chip)",
  surfaceSlot.includes("<WorkspaceContextHost />") && !surfaceSlot.slice(0, 400).includes("<SurfaceIndicator"),
);

// ---------------------------------------------------------------------------
// 2. Focused behaviour suites (the M1–M5 gates)
// ---------------------------------------------------------------------------
function runSuite(label, command, args) {
  const started = Date.now();
  try {
    const out = execFileSync(command, args, {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10 * 60 * 1000,
      maxBuffer: 32 * 1024 * 1024,
    });
    const tail = out.trim().split("\n").slice(-4).join(" | ");
    results.suites.push({ label, ok: true, ms: Date.now() - started, tail });
    check(`suite passes: ${label}`, true, tail);
  } catch (error) {
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    const tail = output.trim().split("\n").slice(-6).join(" | ");
    results.suites.push({ label, ok: false, ms: Date.now() - started, tail });
    check(`suite passes: ${label}`, false, tail);
  }
}

runSuite(
  "app: resolver + navigator + strip anchors (M1/M2/M3)",
  "npm",
  [
    "run", "test:unit", "-w", "app", "--",
    "WorkspaceContextResolver", "WorkspaceContextNavigator",
    "src/shared/shell/SurfaceIndicator.test.tsx", "src/shared/shell/TabUrlSync.test.tsx", "src/run/RunNavPane.test.tsx",
  ],
);
runSuite(
  "app: chat alignment + continuity (M5)",
  "npm",
  [
    "run", "test:unit", "-w", "app", "--",
    "WorkspaceContextChat", "src/shared/shell/SurfaceChatBridge.scopeSettle.test.tsx", "src/shared/shell/viewRetention/workspaceTabContinuity.test.ts",
  ],
);
runSuite("server: WorkspaceContextAccess + parent scope (M4)", "npm", ["run", "test:run", "-w", "server", "--", "WorkspaceContextAccess"]);

// ---------------------------------------------------------------------------
// 3. Browser proof (M6) — the disposable fixture + the driven workflow
// ---------------------------------------------------------------------------
check(
  "the disposable fixture seeder exists (two actors, two projects, GC run, paper asset)",
  existsSync(resolve(HERE, "seed-workspace-context.mjs")),
);
const proofPath =
  process.env.WORKSPACE_CONTEXT_BROWSER_PROOF ??
  (existsSync("/home/brad/opt/qwen4-fleet/state/tasks/608a87d6-e7cd-45a6-bd01-21fab0fd9bd3/browser-artifacts/coder/workspace-context-browser-proof.json")
    ? "/home/brad/opt/qwen4-fleet/state/tasks/608a87d6-e7cd-45a6-bd01-21fab0fd9bd3/browser-artifacts/coder/workspace-context-browser-proof.json"
    : null);
if (proofPath && existsSync(proofPath)) {
  try {
    const proof = JSON.parse(readFileSync(proofPath, "utf8"));
    results.browserProof = proof;
    check(
      "browser proof summary present (M6 workflow legs recorded)",
      Array.isArray(proof.legs) && proof.legs.length > 0,
      `${proof.legs?.length} legs`,
    );
  } catch {
    results.browserProof = { error: "unreadable proof summary" };
    check("browser proof summary present (M6 workflow legs recorded)", false, proofPath);
  }
} else {
  results.browserProof = null;
  check(
    "browser proof summary present (M6 workflow legs recorded)",
    false,
    "no WORKSPACE_CONTEXT_BROWSER_PROOF and no fleet proof file — run the workflow against the seeded stack and record it",
  );
}

// ---------------------------------------------------------------------------
// Summary for pi-monitor
// ---------------------------------------------------------------------------
results.finishedAt = new Date().toISOString();
results.totals = {
  checks: results.checks.length,
  passed: results.checks.filter((c) => c.ok).length,
  failed: failures,
};
writeFileSync(resolve(ARTIFACT_DIR, "workspace-context-verify-summary.json"), JSON.stringify(results, null, 2));
console.log(
  `\n${results.totals.passed}/${results.totals.checks} checks passed · artifacts in ${ARTIFACT_DIR}`,
);
process.exit(failures ? 1 : 0);