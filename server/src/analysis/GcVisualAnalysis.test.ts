import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { gcVisualHarness } from "../contracts/gcVisualHarness.js";
import { AnalysisRunner } from "./analysisRunner.js";
import { object } from "../revisions/RecordRevisionService.js";
import { workingTraceEnvelope } from "./GcWorkingEvidence.js";
let f: Awaited<ReturnType<typeof gcVisualHarness>>;
beforeAll(async () => {
  f = await gcVisualHarness();
}, 180000);
afterAll(async () => {
  await f?.close();
});
function envelope(
  view: any,
  intent: Record<string, unknown>,
  requestId = crypto.randomUUID(),
) {
  const task = view.state.tasks.find(
    (t: any) => t.taskId === view.state.activeTaskId,
  );
  return {
    taskId: task.taskId,
    actionId: task.currentActionId,
    expectedRevision: view.state.revision,
    requestId,
    intent,
  };
}
async function post(view: any, intent: Record<string, unknown>) {
  const result = await f.app.inject({
    method: "POST",
    url: "/api/agent/interactions/" + view.state.conversationId + "/operations",
    payload: envelope(view, intent),
  });
  expect(result.statusCode, result.body).toBe(200);
  return result.json();
}
const sample = (i: number) => ({
  id: "sample-" + i,
  label: `Sample ${i + 1}`,
  source: {
    folder: {
      deviceId: "source",
      directoryKey: `SAMPLE-${String(i + 1).padStart(2, "0")}.D`,
    },
  },
});
async function open() {
  const result = await f.app.inject({
    method: "POST",
    url: "/api/runs/RUN-GCA-TEST/gc-analysis/open",
    payload: {},
  });
  expect(result.statusCode, result.body).toBe(200);
  return result.json();
}
async function evidence(view: any) {
  const result = await f.app.inject(
    "/api/agent/interactions/" +
      view.state.conversationId +
      "/working-analysis/evidence",
  );
  expect(result.statusCode, result.body).toBe(200);
  return result.json();
}
it("shows ten real integrations, adds two files, excludes and re-integrates in one retained analyzer without approval stops", async () => {
  const view = await open(),
    before = {
      drafts: (await f.ctx.store.list({ kind: "form-draft" })).length,
      collections: (await f.ctx.store.list({ kind: "gc-sample-collection" }))
        .length,
    },
    calls = vi.spyOn(AnalysisRunner.prototype, "executeRun");
  try {
    const configured = await post(view, {
      operation: "update-working-analysis",
      expectedVersion: 0,
      configuration: {
        standardRef: f.standard.annotatedStandardRef,
        samples: Array.from({ length: 10 }, (_, i) => sample(i)),
      },
    });
    const raw = await evidence(configured.view);
    expect(raw.traces).toHaveLength(11);
    expect(raw.traces.filter((t: any) => t.raw)).toHaveLength(10);
    expect(raw.traces[1].timeMin.length).toBeGreaterThan(100);
    expect(calls).not.toHaveBeenCalled();
    const analyzed = await post(configured.view, {
      operation: "analyze-working-samples",
      expectedVersion: configured.working.version,
    });
    expect(
      Object.values(analyzed.working.jobs).map((j: any) => [j.status, j.error]),
    ).toEqual(Array.from({ length: 10 }, () => ["succeeded", undefined]));
    const actual = await evidence(analyzed.view);
    expect(actual.traces).toHaveLength(11);
    expect(actual.matrix.columns).toHaveLength(11);
    expect(
      actual.traces
        .slice(1)
        .every(
          (t: any) =>
            t.peakArtifactId && t.signalArtifactId && t.peaks.length > 0,
        ),
    ).toBe(true);
    expect(calls).toHaveBeenCalledTimes(10);
    console.info("Ten integrations completed");
    const originalIds = Object.fromEntries(
      Object.entries(analyzed.working.selectedResults).map(([id, result]) => [
        id,
        (result as any).analysisRunId,
      ]),
    );
    const config = structuredClone(analyzed.working.configuration);
    config.samples.push(sample(10), sample(11));
    const added = await post(analyzed.view, {
      operation: "update-working-analysis",
      expectedVersion: analyzed.working.version,
      configuration: config,
    });
    const more = await post(added.view, {
      operation: "analyze-working-samples",
      expectedVersion: added.working.version,
      sampleIds: ["sample-10", "sample-11"],
    });
    expect(calls).toHaveBeenCalledTimes(12);
    console.info("Two added integrations completed");
    for (const [id, run] of Object.entries(originalIds))
      expect(more.working.selectedResults[id].analysisRunId).toBe(run);
    const masked = structuredClone(more.working.configuration);
    masked.excludedStandardPeaks = [1];
    const excluded = await post(more.view, {
      operation: "update-working-analysis",
      expectedVersion: more.working.version,
      configuration: masked,
    });
    const visible = await evidence(excluded.view);
    expect(visible.traces).toHaveLength(13);
    expect(visible.matrix.rows[0].cells["sample-0"].state).toBe("excluded");
    expect(visible.traces[1].peaks.length).toBeGreaterThan(0);
    expect(calls).toHaveBeenCalledTimes(12);
    const parameters = structuredClone(excluded.working.configuration);
    parameters.samples[0].parameters.peak_width_s += 1;
    const edited = await post(excluded.view, {
      operation: "update-working-analysis",
      expectedVersion: excluded.working.version,
      configuration: parameters,
    });
    const previous = await evidence(edited.view);
    expect(previous.traces[1].analysisRunId).toBe(originalIds["sample-0"]);
    expect(previous.diagnostics["sample-0"]).toMatch(/Previous integration/);
    const retried = await post(edited.view, {
      operation: "analyze-working-samples",
      expectedVersion: edited.working.version,
      sampleIds: ["sample-0"],
      rerun: true,
    });
    expect(calls).toHaveBeenCalledTimes(13);
    expect(retried.working.selectedResults["sample-0"].analysisRunId).not.toBe(
      originalIds["sample-0"],
    );
    for (const id of Object.keys(originalIds).filter((id) => id !== "sample-0"))
      expect(retried.working.selectedResults[id].analysisRunId).toBe(
        originalIds[id],
      );
    console.info("Selective rerun completed");
    const final = await evidence(retried.view),
      trace = final.traces[1],
      run = (await f.ctx.store.get(trace.analysisRunId))!,
      refs = object(object(run.payload).outputManifest).artifactRefs;
    expect(object(object(refs).peak_table).artifactRecordId).toBe(
      trace.peakArtifactId,
    );
    expect(object(object(refs).signal_plus_baseline).artifactRecordId).toBe(
      trace.signalArtifactId,
    );
    const saved = await post(retried.view, {
      operation: "save-working-view",
      expectedVersion: retried.working.version,
      evidenceHash: final.evidenceHash,
    });
    expect(saved.working.frozenViews.at(-1).evidence.matrix).toEqual(
      final.matrix,
    );
    expect(saved.working.state).toBe("unreleased");
    expect((await evidence(saved.view)).matrix).toEqual(final.matrix);
    expect(calls).toHaveBeenCalledTimes(13);
    expect((await f.ctx.store.list({ kind: "form-draft" })).length).toBe(
      before.drafts,
    );
    expect(
      (await f.ctx.store.list({ kind: "gc-sample-collection" })).length,
    ).toBe(before.collections);
    expect(await f.ctx.store.list({ kind: "gc-analysis-report" })).toHaveLength(
      0,
    );
  } finally {
    calls.mockRestore();
  }
}, 600000);
it("allows an original unannotated standard and sample to be inspected without a completed standard review", async () => {
  // Use a new original task, preserving the first saved working comparison.
  const view = await open(),
    old = (
      await f.app.inject(
        "/api/agent/interactions/" +
          view.state.conversationId +
          "/working-analysis",
      )
    ).json(),
    config = {
      standardSource: {
        source: { folder: { deviceId: "source", directoryKey: "SAMPLE-01.D" } },
      },
      samples: [sample(1)],
    };
  const selected = await post(view, {
    operation: "update-working-analysis",
    expectedVersion: old?.version ?? 0,
    configuration: config,
  });
  const run = await post(selected.view, {
    operation: "analyze-working-samples",
    expectedVersion: selected.working.version,
  });
  const visible = await evidence(run.view);
  const saved = await post(run.view, {
    operation: "save-working-view",
    expectedVersion: run.working.version,
    evidenceHash: visible.evidenceHash,
  });
  expect(saved.working.frozenViews.at(-1).evidence.presentation).toEqual(
    visible.presentation,
  );
  expect(visible.presentation.defaultMetric).toBe("area_pa_min");
  expect(visible.standardStatus).toBe("provisional");
  expect(visible.traces).toHaveLength(2);
  expect(
    visible.targets.every((t: any) => t.label.startsWith("Reference peak")),
  ).toBe(true);
  expect(
    visible.traces[0].peaks.length,
    JSON.stringify({
      jobs: run.working.jobs,
      diagnostics: visible.diagnostics,
    }),
  ).toBeGreaterThan(0);
  expect(
    Object.values(run.working.jobs)
      .filter((j: any) => j.sampleId === "__standard")
      .at(-1),
  ).toMatchObject({ status: "succeeded" });
}, 180000);
it("preserves raw extrema, boundaries and a narrow measured apex when downsampling for an overlay", () => {
  const axis = Array.from({ length: 10000 }, (_, i) => i / 100),
    values = axis.map(() => 0);
  values[1234] = 400;
  values[1456] = -3;
  const shown = workingTraceEnvelope(axis, values, 40, undefined, undefined, [
    12.34,
  ]);
  expect(shown.signalPa).toContain(400);
  expect(shown.signalPa).toContain(-3);
  expect(shown.timeMin[0]).toBe(0);
  expect(shown.timeMin.at(-1)).toBe(99.99);
  expect(shown.sourceSampleCount).toBe(10000);
  expect(shown.timeMin.length).toBeLessThan(100);
});
