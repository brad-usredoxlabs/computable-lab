import { describe, it, expect } from "vitest";
import { PassageIndex } from "./PassageIndex.js";
import { loadPassagePolicy } from "./policy.js";
const policy = loadPassagePolicy();
const manifest = (key: string, headerHash = "h1") => ({ key, recordId: "R", adapterId: "a", adapterVersion: "1", extractorVersion: "1", sourceHash: "s", headerHash, state: "ready" as const, sourceState: "current" });
const citation = (id: string, excerpt: string) => ({ id, excerpt, sourceClass: "record", meaning: "document", sourceState: "current", locator: { kind: "record-commit", recordId: "R", schemaId: "s", repositoryId: "r", commit: "a".repeat(40), path: "p", blobHash: "b".repeat(40), contentHash: "c".repeat(64), fieldPath: "$.x", adapter: { id: "a", version: "1" }, anchor: { kind: "text-range", quality: "observed", span: { start: 0, end: excerpt.length, representation: "source-text", offsetUnit: "utf16-code-units" } }, textHash: "d".repeat(64) } } as any);
describe("independent generation challenge", () => {
    it("invalidates when a failed canonical manifest becomes ready under the same key", () => {
        const index = new PassageIndex(":memory:", policy);
        try {
            const failed = { ...manifest("same"), state: "failed" as const, diagnostic: { code: "extraction-unavailable" as const, message: "temporary" } };
            index.put(failed, [], true);
            const before = index.state("generation");
            index.put(manifest("same"), [citation("new", "new visible marker")], true);
            expect(index.state("generation")).not.toBe(before);
        }
        finally {
            index.close();
        }
    });
});
