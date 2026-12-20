# Local document benchmarks

The CLI in `scripts/cl-benchmark` runs offline with the server's Node dependencies, an installed or cached tsx runtime, and Poppler. Supply an executable with `CL_BENCH_TSX` if needed. `CL_CORPUS` selects a private directory outside Git. The default is `~/Documents/computable-lab-corpus`. Set `CL_BENCH_CONFIG` to the local application configuration for comprehension. Only a listener on a local interface is accepted. Check that the listener itself runs local inference before using private data.

## Prepare a new benchmark

Keep originals under `protocols/`. Run `scripts/cl-benchmark inventory` for paths and SHA-256 digests. Create `benchmark/development.json` and `benchmark/held-out.json` using the versioned contract in `server/src/benchmark/contract.ts`. The example below is synthetic. Use a distinct family, path and digest for the other split.

```json
{
  "version": 1,
  "split": "development",
  "documents": [
    {"path":"protocols/atlas.pdf","family":"atlas","sha256":"0000000000000000000000000000000000000000000000000000000000000000"}
  ],
  "discovery": [
    {"id":"D1","question":"City Atlas","source":"protocols/atlas.pdf","page":1},
    {"id":"D2","question":"Unrelated title","source":null}
  ],
  "comprehension": [
    {"id":"C1","question":"What is the title?","source":"protocols/atlas.pdf","page":1,"answers":["City Atlas"],"evidence":"City Atlas"}
  ]
}
```

A missing-answer case uses null for both answers and evidence. Have an independent reader verify the labels. Run `scripts/cl-benchmark freeze` once to validate the split and record the two digests. Prepare a new version in a separate private directory for changed labels. File permissions and digests catch mistakes. Keep answer keys inaccessible to optimization workers through separate user accounts or mounts.

## Run and compare

```sh
scripts/cl-benchmark run discovery
scripts/cl-benchmark run comprehension
scripts/cl-benchmark run retention
scripts/cl-benchmark run all
scripts/cl-benchmark compare FIRST_RUN_DIRECTORY_NAME SECOND_RUN_DIRECTORY_NAME
```

Runs default to development. Use `--held-out` only for final evaluation. Compare also accepts `latest` for the newest completed development run of all suites and `baseline` for the directory named in the private `benchmark/baseline.json` field `run`. Commands return 0 on success, 1 on a benchmark failure or comparison regression and 2 on setup errors. A comparison can pass when both runs have the same failures.

Discovery seeds native extracted pages in a disposable isolated CL repository and exercises the authorized search service. This measures local retrieval separately from web search and UI behavior. A hit on an incomplete index can earn credit, but the suite fails the coverage check. Comprehension uses the native page reader and a benchmark-specific constrained prompt. It measures short-answer and literal quote accuracy on supplied pages. Retention uses synthetic documents, independent readers and a reopened repository. No credentials, document content or model output should be checked into this repository.
