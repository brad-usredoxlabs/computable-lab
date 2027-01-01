/**
 * End-to-end M3 test: apply a reviewed baseline correction per sample and
 * undo it exactly, through the REAL working-analysis operation pipeline
 * (agent task operations → GcWorkingAnalysis.applyBaseline → production
 * executor driver → session baselineChanges → evidence projection).
 *
 * Ground rules asserted here mirror the acceptance contract:
 *  - apply records the exact candidate (method, pinned library version,
 *    deterministic candidate key) and the prior integration;
 *  - the evidence projection replaces the peak table and carries the
 *    declared baseline method;
 *  - undo restores the saved integration exactly (nothing is destroyed);
 *  - stale versions and undeclared methods are rejected BY NAME;
 *  - a frozen decision snapshot carries the per-sample baselineCorrection.
 */
import { afterEach, beforeEach, expect, it } from "vitest";
import { gcVisualHarness } from "../contracts/gcVisualHarness.js";
import { AgentTaskRuntime } from "../agent-runtime/AgentTaskRuntime.js";
import { WorkingAnalysisStore } from "./WorkingAnalysis.js";

let f: Awaited<ReturnType<typeof gcVisualHarness>>;
beforeEach(async () => {
  f = await gcVisualHarness();
}, 180000);
afterEach(async () => f?.close());

function body(
  view: any,
  intent: Record<string, unknown>,
  requestId = crypto.randomUUID(),
) {
  const t = view.state.tasks.find(
    (t: any) => t.taskId === view.state.activeTaskId,
  );
  return {
    taskId: t.taskId,
    actionId: t.currentActionId,
    expectedRevision: view.state.revision,
    requestId,
    intent,
  };
}
async function post(view: any, intent: Record<string, unknown>) {
  const r = await f.app.inject({
    method: "POST",
    url: "/api/agent/interactions/" + view.state.conversationId + "/operations",
    payload: body(view, intent),
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
}
async function open() {
  const runtime = new AgentTaskRuntime(f.ctx, f.taskRoot, f.actor),
    state = await runtime.attach({
      binding: {
        endpoint: "event-editor",
        scope: "RUN-GCA-TEST",
        threadId: "baseline-apply-" + crypto.randomUUID(),
      },
    }),
    started = (
      await runtime.command(state.conversationId, {
        expectedRevision: state.revision,
        commandId: crypto.randomUUID(),
        command: {
          type: "start-task",
          requestId: crypto.randomUUID(),
          prompt: "Compare my GC samples and save the intended results",
          context: {
            originRoute: "/runs/RUN-GCA-TEST",
            editorContext: { runId: "RUN-GCA-TEST" },
          },
        },
      })
    ).state;
  const r = await f.app.inject({
    method: "POST",
    url: "/api/runs/RUN-GCA-TEST/gc-analysis/open",
    payload: { conversationId: started.conversationId },
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
}
async function evidence(view: any) {
  const r = await f.app.inject(
    "/api/agent/interactions/" + view.state.conversationId + "/working-analysis/evidence",
  );
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
}
async function sessionOf(workingId: string) {
  return (await new WorkingAnalysisStore(f.ctx, f.actor).read(workingId)).session;
}
function traceOf(evidence: any, sampleId: string) {
  const trace = evidence.traces.find((t: any) => t.id === sampleId);
  expect(trace, "the sample trace is missing from the evidence").toBeTruthy();
  return trace;
}

it("applies a reviewed baseline correction per sample, carries it into the frozen snapshot, and undoes it exactly", async () => {
  const view = await open();
  const selected = await post(view, {
    operation: "update-working-analysis",
    expectedVersion: 0,
    configuration: {
      title: "Baseline apply and undo",
      standardRef: f.standard.annotatedStandardRef,
      samples: [
        {
          id: "sample-one",
          label: "Sample one",
          source: { folder: { deviceId: "source", directoryKey: "SAMPLE-01.D" } },
        },
      ],
      display: { metric: "area_pa_min" },
    },
  });
  const analyzed = await post(selected.view, {
    operation: "analyze-working-samples",
    expectedVersion: selected.working.version,
    sampleIds: ["sample-one"],
  });
  const workingId = analyzed.working.id,
    before = await sessionOf(workingId),
    evidenceBefore = await evidence(analyzed.view),
    traceBefore = traceOf(evidenceBefore, "sample-one");
  expect(before.baselineChanges ?? {}).toEqual({});
  const savedPeaks = structuredClone(traceBefore.peaks);

  // --- apply: the session records the exact candidate and the prior result.
  const applied = await post(analyzed.view, {
    operation: "apply-gc-baseline",
    expectedVersion: analyzed.working.version,
    sampleIds: ["sample-one"],
    baselineMethod: "arpls",
    baselineParams: {},
  });
  const afterApply = await sessionOf(workingId),
    change = afterApply.baselineChanges?.["sample-one"];
  expect(change, "the applied correction is recorded in the session").toBeTruthy();
  expect(change!.method).toBe("arpls");
  expect(change!.libraryVersion).toBe("1.2.1");
  expect(change!.candidateKey.length).toBeGreaterThan(8);
  expect(change!.peakRows.length).toBeGreaterThan(0);
  expect(change!.priorResult).toBeTruthy();
  // The applied table comes from the pinned v2.1 engine and the provenance
  // records the engine's own self-declared version (review: engine mismatch).
  expect(change!.provenance.engine).toMatchObject({
    module: "computable_lab_analysis.peak_integration_v2_1",
    engineVersion: "2.1.0",
  });
  expect(applied.working.version).toBe(analyzed.working.version + 1);

  // --- evidence: the projection replaces the peak table and declares the method.
  const evidenceApplied = await evidence(applied.view),
    traceApplied = traceOf(evidenceApplied, "sample-one");
  expect(traceApplied.baselineMethod).toMatchObject({ method: "arpls", libraryVersion: "1.2.1" });
  expect(traceApplied.baseline).toBeTruthy();
  expect(traceApplied.baseline.length).toBe(traceApplied.signalPa.length);
  expect(traceApplied.baselineUnavailable).toBeUndefined();
  expect(traceApplied.peaks).toEqual(change!.peakRows);
  expect(traceApplied.representation).toContain("corrected by applied baseline");
  // The displayed signal is unchanged: only the peak table and baseline view differ.
  expect(traceApplied.signalPa).toEqual(traceBefore.signalPa);

  // --- idempotence: re-applying the same reviewed candidate changes nothing.
  const reapplied = await post(applied.view, {
    operation: "apply-gc-baseline",
    expectedVersion: applied.working.version,
    sampleIds: ["sample-one"],
    baselineMethod: "arpls",
    baselineParams: {},
  });
  const afterReapply = await sessionOf(workingId);
  expect(Object.keys(afterReapply.baselineChanges ?? {})).toHaveLength(1);
  expect(afterReapply.baselineChanges!["sample-one"]!.candidateKey).toBe(change!.candidateKey);
  expect(afterReapply.baselineChanges!["sample-one"]!.peakRows).toEqual(change!.peakRows);
  expect(reapplied.working.version).toBe(applied.working.version);

  // --- freeze: the decision snapshot carries the per-sample provenance.
  const shown = await evidence(reapplied.view),
    frozen = await post(reapplied.view, {
      operation: "freeze-working-analysis",
      expectedVersion: reapplied.working.version,
      evidenceHash: shown.evidenceHash,
    });
  const frozenSample = frozen.decision.snapshot.samples.find(
    (s: any) => s.id === "sample-one",
  );
  expect(frozenSample.baselineCorrection).toMatchObject({
    method: "arpls",
    libraryVersion: "1.2.1",
    candidateKey: change!.candidateKey,
  });
  const afterFreeze = await sessionOf(workingId);

  // --- undo: the saved integration is restored exactly; nothing was destroyed.
  const undone = await post(frozen.view, {
    operation: "undo-gc-baseline",
    expectedVersion: afterFreeze.version,
    sampleIds: ["sample-one"],
  });
  const afterUndo = await sessionOf(workingId);
  expect(afterUndo.baselineChanges ?? {}).toEqual({});
  const evidenceUndone = await evidence(undone.view),
    traceUndone = traceOf(evidenceUndone, "sample-one");
  expect(traceUndone.peaks).toEqual(savedPeaks);
  expect(traceUndone.baselineMethod).toBeUndefined();

  // --- stale candidates are rejected by name, never silently applied.
  const stale = await f.app.inject({
    method: "POST",
    url: "/api/agent/interactions/" + view.state.conversationId + "/operations",
    payload: body(view, {
      operation: "apply-gc-baseline",
      expectedVersion: 0,
      sampleIds: ["sample-one"],
      baselineMethod: "arpls",
      baselineParams: {},
    }),
  });
  expect(stale.statusCode).toBe(409);
  expect(stale.body).toContain("changed");

  // --- undeclared methods and empty scopes are refused by name.
  const unknown = await f.app.inject({
    method: "POST",
    url: "/api/agent/interactions/" + view.state.conversationId + "/operations",
    payload: body(view, {
      operation: "apply-gc-baseline",
      expectedVersion: (await sessionOf(workingId)).version,
      sampleIds: ["sample-one"],
      baselineMethod: "no-such-method",
      baselineParams: {},
    }),
  });
  expect(unknown.statusCode).toBe(400);
  expect(unknown.body).toContain("not declared");

  const empty = await f.app.inject({
    method: "POST",
    url: "/api/agent/interactions/" + view.state.conversationId + "/operations",
    payload: body(view, {
      operation: "apply-gc-baseline",
      expectedVersion: (await sessionOf(workingId)).version,
      sampleIds: [],
      baselineMethod: "arpls",
      baselineParams: {},
    }),
  });
  expect(empty.statusCode).toBe(400);

  // --- undoing a sample with no applied correction is refused by name.
  const nothing = await f.app.inject({
    method: "POST",
    url: "/api/agent/interactions/" + view.state.conversationId + "/operations",
    payload: body(view, {
      operation: "undo-gc-baseline",
      expectedVersion: (await sessionOf(workingId)).version,
      sampleIds: ["sample-one"],
    }),
  });
  expect(nothing.statusCode).toBe(409);
  expect(nothing.body).toContain("no applied baseline correction");
}, 600000);
