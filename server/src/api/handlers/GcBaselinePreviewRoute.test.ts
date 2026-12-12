/**
 * Route-level integration test for the GC baseline endpoints (M1/M2).
 *
 * The review found that POST /gc/baseline-preview dispatched mode='baseline'
 * into a driver that only knew trace/preview modes, so the UI preview path
 * always failed. These tests exercise the REAL fastify routes and handler
 * (createGcPreviewHandlers) with only the OS process boundary stubbed: the
 * executor's JSON stdin/stdout protocol is honoured exactly, so the route →
 * handler → spawn-payload → response-forwarding chain is verified end to
 * end. The Python-side semantics are pinned separately by
 * tests/test_peak_integration_baseline.py::TestGcPreviewBaselineDispatch.
 */
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

import { createGcPreviewHandlers } from "./GcPreviewHandlers.js";

/** Canned decode of the synthetic acquisition (same ground truth as the
 * executor fixtures: 0.05 min spacing, 0–40 min). */
const TRACE = {
  success: true,
  timeMin: Array.from({ length: 801 }, (_, i) => i * 0.05),
  signalPa: Array.from({ length: 801 }, (_, i) => 100 + 4 * i * 0.05),
  t0Min: 0,
  tEndMin: 40,
  nPoints: 801,
};
const FIT = {
  success: true,
  fit: {
    method: "arpls",
    baseline: Array.from({ length: 801 }, (_, i) => 100 + 4 * i * 0.05),
    residual: new Array(801).fill(0),
    fitAxis: Array.from({ length: 801 }, (_, i) => i * 0.05),
    nativeSpacingMin: 0.05,
    sampleCount: 801,
    fitSampleCount: 801,
    offRegions: [],
    offRegionPolicy: "hold-nearest",
    reproducibility: "deterministic",
    fitDiagnostics: [],
    effectiveParams: { lam: 1e6, diff_order: 2, max_iter: 50, tol: 1e-6 },
    library: "pybaselines",
    libraryVersion: "1.2.1",
  },
};

function makeChild(respond: (payload: Record<string, unknown>) => Record<string, unknown>) {
  const child = new EventEmitter() as EventEmitter & {
    stdout: PassThrough;
    stderr: PassThrough;
    stdin: PassThrough;
  };
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  let written = "";
  child.stdin = new PassThrough();
  child.stdin.on("data", (chunk: Buffer) => {
    written += chunk.toString("utf8");
  });
  child.stdin.on("finish", () => {
    const payload = written ? (JSON.parse(written) as Record<string, unknown>) : {};
    const out = respond(payload);
    process.nextTick(() => {
      child.stdout.end(JSON.stringify(out));
      child.emit("close", 0);
    });
  });
  return child;
}

function stubContext(has = true) {
  return {
    storageService: {
      has: () => has,
      getProvider: () => ({
        read: async (path: string) => {
          if (path.endsWith("SAMPLE.XML")) throw new Error("optional file absent");
          return Readable.from([Buffer.from("synthetic-ch-bytes")]);
        },
      }),
    },
  } as never;
}

async function buildApp(has = true): Promise<FastifyInstance> {
  const app = Fastify();
  const handlers = createGcPreviewHandlers(stubContext(has));
  app.get("/gc/baseline-methods", handlers.baselineMethods.bind(handlers));
  app.post("/gc/baseline-preview", handlers.baselinePreview.bind(handlers));
  return app;
}

let app: FastifyInstance;
beforeEach(() => {
  spawnMock.mockReset();
  spawnMock.mockImplementation(
    (_cmd: string, _args: string[]) =>
      makeChild((payload) => (payload.mode === "trace" ? TRACE : FIT)),
  );
});
afterEach(async () => {
  await app?.close();
});

describe("GET /gc/baseline-methods", () => {
  it("serves the declared registry data (methods, params, pin)", async () => {
    app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/gc/baseline-methods" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.methods).toMatchObject({
      arpls: {},
      asls: {},
      snip: {},
      "rolling-ball": {},
    });
    expect(body.library.name).toBe("pybaselines");
    expect(body.library.pin).toBe("1.2.1");
    expect(body.methods.arpls.params).toBeTruthy();
  });
});

describe("POST /gc/baseline-preview", () => {
  it("decodes the trace, then dispatches mode=baseline through the real driver", async () => {
    app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/gc/baseline-preview",
      payload: { deviceId: "dev", directoryKey: "EGG3", method: "arpls", params: {} },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.fit.method).toBe("arpls");
    expect(body.fit.libraryVersion).toBe("1.2.1");
    expect(body.fit.fitAxis.length).toBe(body.fit.baseline.length);
    // The chain: first spawn decodes the trace, second spawns the baseline
    // fit over the DECODED axis/values (never raw CH bytes).
    expect(spawnMock).toHaveBeenCalledTimes(2);
    const baselineCall = spawnMock.mock.calls[1];
    expect(baselineCall[1]).toEqual(["-m", "computable_lab_analysis.gc_preview"]);
  });

  it("rejects an incomplete request before any executor spawn", async () => {
    app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/gc/baseline-preview",
      payload: { deviceId: "dev", directoryKey: "EGG3" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ success: false, code: "INPUT_INVALID" });
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("names a missing storage device instead of guessing", async () => {
    app = await buildApp(false);
    const res = await app.inject({
      method: "POST",
      url: "/gc/baseline-preview",
      payload: { deviceId: "absent", directoryKey: "EGG3", method: "arpls" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("DEVICE_NOT_FOUND");
  });

  it("forwards a named executor failure as 422 without synthesising a fit", async () => {
    spawnMock.mockImplementation(
      (_cmd: string, _args: string[]) =>
        makeChild((payload) =>
          payload.mode === "trace"
            ? TRACE
            : { success: false, code: "NEGATIVE_RESIDUALS", error: "the fit's residuals exceed the declared tolerance" },
        ),
    );
    app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/gc/baseline-preview",
      payload: { deviceId: "dev", directoryKey: "EGG3", method: "snip" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      success: false,
      code: "NEGATIVE_RESIDUALS",
      error: expect.stringContaining("tolerance"),
    });
  });
});
