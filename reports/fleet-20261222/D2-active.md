# Stable passage page order

The original service broke score ties with a citation ID that incorporates the source revision. In a 24-page ferry fixture the top three pages were 1, 9, 3 in one collection and 8, 5, 2 in another. The collections had the same manual text. Rebuilding the same 1,200-page collection in a different order also changed which matches reached the scorer. All three reproduction tests failed before the repair.

The index and graph merge now use the same ordering. Higher scores still win. Equal scores prefer numbered pages in ascending order, then excerpt text for the same page number. Citation ID and manifest key distinguish remaining ties. The search cursor includes an ordering version so an older offset cannot silently resume against a reordered list.

When the first and last candidate windows are disjoint, the third query considers early pages in authorized matches. Quoted phrases retain their literal filter. Each query returns at most the batch budget plus one sentinel. SQLite can still scan and sort matching rows on overflow. Large production collections were not profiled. Overflow still returns a partial result with a budget gap.

## Verification

Run from server with `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/UnstablePageSelection.test.ts src/retrieval/PageRankingAdversarial.test.ts`.

All ten tests passed. The repeated-heading fixtures returned pages 1, 1, 2 across changed IDs, reversed publication, and republication. Both sources were represented. The stronger phrase match on page 4 remained first across the four-manual adversarial collections. Other checks covered reopening, revocation, unrelated readers, missing terms, bounded reads and versioned citations. Identical page text and page numbers can still have different citation IDs. These checks measure stability and do not establish relevance for every tied result.
