# Shared field and creation-journey contracts — 2026-11-18

Implemented before starting Prompt 4, on `journey/creation-recovery`.

Run both suites from the repository root:

```sh
npm run test:journey-contracts
```

The command uses each workspace's existing Vitest configuration. All record
writes go to disposable temporary repositories with real Ajv schemas, lint
rules, record storage, policies and authorization. The tests do not call a
model or write to the running application's corpus.

## Field contract suite

- `server/src/contracts/FieldContract.test.ts` enumerates the actual vocabulary:
  **176 declared argument slots across 32 verbs**. Each supplied sentinel must
  survive shorthand lift/parse and normalization, or produce an explicit
  argument- and action-bound unsupported-field diagnostic. New argument names
  require a test value in `contracts/field-values.yaml`. Another test checks
  that unsupported-field declarations join to actual vocabulary arguments.
- `server/src/contracts/EventFieldContract.test.ts` drives five semantic cases
  through the real compiler, deck binding, schema/lint validation, persistence
  and reopening a fresh store. Three additional cases require a blocking,
  visible explanation and no applicable events for unsupported values.
- `app/src/contracts/FieldProjection.test.tsx` reads the **same five public event
  fixtures** and uses the actual timeline, well-state projector and tooltip.
  It checks proposed and saved incubation/mix conditions, explicit zero CO₂,
  well subsets, addition/seed volume and cell counts. Only the editor state
  provider is substituted.

The five semantic cases live in `contracts/event-cases.yaml`; the server proves
that their expected public fragments actually occur in compiled and saved
events. These are shared contract fixtures, rather than separately invented
server and UI examples. Add new semantic cases there as operations expand.

Coverage boundary: all 176 slots are checked through normalization. Five
semantic cases extend through saved records and native UI projection. This is
not exhaustive saved-event/UI coverage for every declared slot, nor a test of
natural-language extraction by a particular model.

## Creation-journey lifecycle suite

`server/src/contracts/JourneyLifecycle.test.ts` runs shared scenarios for the
six cases in `contracts/journey-cases.yaml`: labware, material, vendor product,
single-active stock, liquid mixture stock, and cell stock.

The **41 checks** cover:

- Parking the original request and its saved run/graph revisions.
- Creating schema-valid records; preparation paths use the real typed form
  compiler and explicit Accept service. Labware/material/product paths use
  their existing record CRUD boundary.
- Interrupting a stock write after earlier staged writes, then accepting again
  concurrently without duplicate records or changed identities.
- Reopening the filesystem with a new store/service after clearing the held
  compiler cache; restoring original run, selection and unrelated instruction.
- Retrying after losing the preview response, including concurrent returns;
  returning only a preview and leaving the original run and graph unchanged.
- Preserving A2/H5, 73 µL additions, or 12,345 cells using the fixture's explicitly
  assumed 437 cells/µL source density; preserving the sibling incubation's
  duration, temperature and CO₂.
- Rejecting changed run/graph or directly returned source revisions, wrong
  actor/thread/instruction, missing answers, wrong record identity/type/request,
  and mismatched hierarchy links even with freshly supplied revisions.

Negative scenarios use valid compilation callbacks and answers except for the
specific value being challenged, assert compilation was never invoked, and
include a valid-return control. They cannot pass just because compilation
throws an unrelated error. Source revision checks cover the direct returned
concept/product/spec/recipe/instance/derivation references, not every transitive
component record. Applying a preview remains a separate explicit UI action.

## Defects exposed and fixed

Bare action-level cell counts now reach event expansion. Seed expansion retains
canonical volume and selected wells. Mix expansion retains stated duration,
temperature, speed and well scope; incubation retains stated speed, including
schema and client type support. Labware returns now require the same matching
typed answer identity as material returns.

Declared dilution/passaging ratios and serial-dilution source wells currently
lack consumers that realize those values. The declarative
`config/drafting/unrealized-arguments.yaml` keeps these requests blocked with
an argument-bound explanation instead of silently completing. Scalar symbolic
well labels retain their existing dedicated diagnostic. Implementing these
operations later requires replacing the blocked cases with positive semantic
cases, rather than removing their protection alone.

## Validation

- New suites: **231 passing** — 177 vocabulary/declaration checks, 8 compiler
  persistence/diagnostic cases, 41 lifecycle cases and 5 native UI cases.
- Broader server regression: **697 passing, 21 failing** across 78 files. All
  21 failure names reproduce on an unchanged checkout of `51f08d8a3`; they
  include existing golden/manifest drift, fixture resolution expectations and
  the structural import allowlist. No goldens were reblessed.
- Relevant existing app regressions: **90 passing** across 16 files.
- Typechecks retain the existing **6 server / 10 app diagnostics**, with none
  in the new suites. These are not globally clean typecheck results.
- Restarted the API and checked the actual app in Chromium. Prompt 3a still
  has 84 saved events, the first 83 unchanged, incubation in all 96 well
  histories, 10,000 cells in each of the 32 previously seeded wells, and all
  prior contents and volumes preserved. No new prompt or Apply was sent.

Local logs: `/tmp/cl-contract-suite-final2.log`,
`/tmp/cl-contract-server-regression-final.log`,
`/tmp/cl-contract-server-baseline2.log`, `/tmp/cl-contract-app-regression.log`,
and `/tmp/cl-contract-browser-verify.log`. Browser evidence is under the active
acceptance workspace's `evidence/shared-contracts/` directory.

Prompt 4 has not been started.
