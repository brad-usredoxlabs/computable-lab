import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { create } from "../contracts/recordHarness.js";
import { token } from "../revisions/RecordRevisionService.js";
import { retrievalFixture as fixture } from "./retrievalFixture.js";
const FILLER = "harbour walk ".repeat(20) + "\n";
const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ pageNumber: i + 1, text: i === 1 ? "" : FILLER }));
const guide = (id: string, n: number) => ({ kind: "vendor-pdf", recordId: id, title: "Synthetic " + id, state: "extracted", source: { engine: "upload", url: "https://example.test/" + id + ".pdf", ingestedAt: "2026-12-17T00:00:00Z" }, extractedText: pages(n) });
const workerTick = async (f: any) => { await (f.service as any).run.call(f.service, true); };
describe("independent begin-attempt challenge", () => {
    it("keeps the prior generation and queued job when attempt registration fails", async () => {
        const f = await fixture();
        try {
            const id = "VPDF-BEGIN";
            await create(f.ctx, "vendor-pdf", guide(id, 3));
            await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(id))!, "USR-CONTRACT");
            await f.refresh();
            const db = f.service.index.db;
            const before = db.prepare("SELECT manifest_key FROM current_sources WHERE record_id=?").get(id) as any;
            const record = (await f.ctx.store.get(id))!;
            const failing = guide(id, 5);
            const update = await f.ctx.store.update({ envelope: { ...record, payload: failing }, expectedSha: token(record)! });
            expect(update.success).toBe(true);
            await f.metadata.rebuild(join(f.root, "empty"));
            const original = f.service.index.beginAttempt.bind(f.service.index);
            let calls = 0;
            (f.service.index as any).beginAttempt = (key: string, recordId: string) => {
                calls++;
                if (calls === 1)
                    throw new Error("injected begin attempt failure");
                return original(key, recordId);
            };
            await workerTick(f);
            (f.service.index as any).beginAttempt = original;
            const after = db.prepare("SELECT manifest_key FROM current_sources WHERE record_id=?").get(id) as any;
            expect(after?.manifest_key).toBe(before?.manifest_key);
            expect(f.service.index.jobs(10).map((j: any) => j.record_id)).toContain(id);
            await workerTick(f);
            expect(f.service.index.jobs(10)).toHaveLength(0);
            const key = f.service.index.current().find(row => row.record_id === id)!.manifest_key;
            expect(key).not.toBe(before.manifest_key);
            expect(f.service.index.manifest(key)?.state).toBe("ready");
        }
        finally {
            await f.close();
        }
    }, 240000);
});
