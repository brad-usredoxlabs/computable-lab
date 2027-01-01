/** Disposable synthetic acquisitions for real decoder/runner/visual contracts.
 * Never loads live configuration or actual laboratory evidence. */
import Fastify from "fastify";
import { getCompoundClassRegistry } from "../registry/CompoundClassRegistry.js";
import { cp, writeFile, utimes } from "node:fs/promises";
import { join } from "node:path";
import { gcAnalysisHarness, gcTestActor } from "./gcAnalysisHarness.js";
import { registerMaterialTaskRoutes } from "../api/routes/material-tasks.js";
import { registerGcReviewRoutes } from "../analysis/GcReview.js";
import { createStorageHandlers } from "../api/handlers/StorageHandlers.js";
export function visualChromatogram(sample = 0) {
  const n = 6000,
    header = Buffer.alloc(6144),
    body = Buffer.alloc(n * 2);
  header.writeUInt32BE(13, 264);
  header[326] = 3;
  Buffer.from([0x31, 0, 0x38, 0]).copy(header, 327);
  header.writeFloatBE(3000, 282);
  header.writeFloatBE(300000, 286);
  header.writeDoubleBE(0, 4724);
  header.writeDoubleBE(1.302083401242271e-4, 4732);
  let prior = 0,
    delta = 0;
  for (let i = 0; i < n; i++) {
    const time = 0.05 + (4.95 * i) / (n - 1),
      shift = sample * 0.002,
      value = Math.round(
        10000 +
          (20000 + sample * 1000) *
            Math.exp(-0.5 * ((time - 1 - shift) / 0.05) ** 2) +
          (12000 + sample * 500) *
            Math.exp(-0.5 * ((time - 3 - shift) / 0.06) ** 2),
      ),
      next = value - prior;
    body.writeInt16BE(next - delta, i * 2);
    prior = value;
    delta = next;
  }
  return Buffer.concat([header, body]);
}
export async function gcVisualHarness() {
  const f = await gcAnalysisHarness(undefined,'evidence-v2'),
    root = join(f.root, "var", "ai-threads"),
    actor = gcTestActor;
  // Browser release qualification exercises the declared new-task default, without a fixture override.
  delete f.ctx.appConfig!.analysis!.workflowVersions;
  f.ctx.appConfig = {
    ...f.ctx.appConfig,
    lab: { ...f.ctx.appConfig?.lab, policyBundleId: "POL-REGULATED" },
  } as typeof f.ctx.appConfig;
  f.ctx.localIdentityService = {
    resolveRequestUser: async () => ({ userId: actor }),
  } as any;
  for (let i = 0; i < 12; i++) {
    const name = `SAMPLE-${String(i + 1).padStart(2, "0")}.D`;
    await cp(join(f.source, "SAMPLE.D"), join(f.source, name), {
      recursive: true,
    });
    await writeFile(join(f.source, name, "FID1A.CH"), visualChromatogram(i));
    // Storage dates are fixture evidence about older files, not inferred acquisition dates.
    const date=new Date(i<10?'2026-11-29T12:00:00Z':'2020-10-24T12:00:00Z');
    for(const path of [join(f.source,name,'FID1A.CH'),join(f.source,name,'SAMPLE.XML'),join(f.source,name)])await utimes(path,date,date);
  }
  const app = Fastify();
  // Same native/GC/storage owners as production; /api is the browser transport prefix.
  await app.register(
    async (routes) => {
      registerMaterialTaskRoutes(routes, f.ctx, root, () => undefined);
      registerGcReviewRoutes(routes, f.ctx);
      routes.get("/compound-classes", async () => ({
        classes: getCompoundClassRegistry().list(),
      }));
      const storage = createStorageHandlers(f.ctx);
      routes.get("/storage/devices", storage.listDevices);
      routes.get("/storage/devices/:id/browse", storage.browse as any);
    },
    { prefix: "/api" },
  );
  return {
    ...f,
    app,
    actor,
    taskRoot: root,
    async close() {
      await app.close();
      await f.close();
    },
  };
}
