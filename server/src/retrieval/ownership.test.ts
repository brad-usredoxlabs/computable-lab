import { describe, it, expect } from "vitest";
import { PassageIndex } from "./PassageIndex.js";
import { loadPassagePolicy } from "./policy.js";
const policy = loadPassagePolicy();
const manifest = (key: string, headerHash = "h1") => ({ key, recordId: "R", adapterId: "a", adapterVersion: "1", extractorVersion: "1", sourceHash: "s", headerHash, state: "ready" as const, sourceState: "current" });
const citation = (id: string, excerpt: string) => ({ id, excerpt, sourceClass: "record", meaning: "document", sourceState: "current", locator: { kind: "record-commit", recordId: "R", schemaId: "s", repositoryId: "r", commit: "a".repeat(40), path: "p", blobHash: "b".repeat(40), contentHash: "c".repeat(64), fieldPath: "$.x", adapter: { id: "a", version: "1" }, anchor: { kind: "text-range", quality: "observed", span: { start: 0, end: excerpt.length, representation: "source-text", offsetUnit: "utf16-code-units" } }, textHash: "d".repeat(64) } } as any);
import { mkdtempSync, rmSync } from "node:fs";
it("preserves a newer writer registering between the completeness check and publication", () => {
    const dir = mkdtempSync("/tmp/idx-");
    const path = dir + "/test.sqlite";
    const a = new PassageIndex(path, policy), b = new PassageIndex(path, policy);
    try {
        const old = a.beginAttempt("k", "R");
        const c = citation("c", "visible marker");
        a.stage("k", old, "R", [c]);
        const db = (a as any).db;
        const transaction = db.transaction.bind(db);
        let newer = "";
        db.transaction = (fn: any) => {
            if (!newer)
                newer = b.beginAttempt("k", "R");
            return transaction(fn);
        };
        const published = a.publish(manifest("k"), old, { rows: 1, bytes: Buffer.byteLength(JSON.stringify(c)) }, true);
        const owner = db.prepare("select attempt from index_attempts where key=?").get("k");
        expect(published).toBe(false);
        expect(owner.attempt).toBe(newer);
    }
    finally {
        a.close();
        b.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
