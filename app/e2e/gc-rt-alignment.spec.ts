import { expect as baseExpect, test, type Locator } from "@playwright/test";
const expect = baseExpect.configure({ timeout: 45_000 });
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

/**
 * M5 browser proof for the two-landmark, per-sample standard-to-sample
 * retention-time alignment. Runs against the isolated synthetic preview
 * (RUN-RT-ALIGNMENT-QA on port 5199) seeded by
 * app/e2e/fixtures/seed-gc-rt-alignment.mts. Never touches a real lab store.
 *
 * Fixture truth (synthetic):
 *   standard peaks  30.00 / 33.60 / 35.10 / 36.60 min
 *   sample A        30.06 / 33.80 / 35.25 / 36.70  (shrinks, slope 29/30)
 *   sample B        30.22 / 33.70 / 35.35 / 37.00  (stretches, slope 11/10)
 *   sample C        30.30 / 33.90 / 35.40 / 36.90  (translates +0.30)
 *   held-out standard peak 35.10 predicts 35.25 / 35.35 / 35.40 (residual 0)
 */
const RUN_ID = "RUN-RT-ALIGNMENT-QA";
const FIXTURE_PATH =
  process.env.GC_RT_ALIGNMENT_FIXTURE ??
  "/home/brad/opt/qwen4-fleet/state/tasks/837cfb89-cd23-444d-962d-5a2e2d9cbe76/preview-5199/fixture.json";
const ARTIFACT_DIR =
  process.env.GC_RT_ALIGNMENT_ARTIFACTS ??
  "/home/brad/opt/qwen4-fleet/state/tasks/837cfb89-cd23-444d-962d-5a2e2d9cbe76/browser-artifacts/coder";
const STD_LABEL_PREFIX = "Standard ·";

const closeTo = (values: number[], expected: number[]) =>
  values.length === expected.length &&
  values.every((v, i) => Math.abs(v - expected[i]!) < 1e-6);

test.describe("GC two-landmark retention alignment (isolated preview)", () => {
  test.skip(
    !existsSync(FIXTURE_PATH),
    `Requires the seeded fixture at ${FIXTURE_PATH} (run app/e2e/fixtures/seed-gc-rt-alignment.mts against the isolated preview store).`,
  );
  test.setTimeout(600_000);

  test("aligns one sample with two measured landmarks, applies, reopens and clears without touching measured data", async ({
    browser,
    request,
    baseURL,
  }) => {
    mkdirSync(ARTIFACT_DIR, { recursive: true });
    const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
    const actor = fixture.actor;
    const headers = { "x-user-id": actor };
    const checks: Array<{ id: string; status: string; detail?: unknown }> = [];
    const errors: string[] = [];
    const record = (id: string, status: string, detail?: unknown) =>
      checks.push({ id, status, detail });

    // ---- Provision a fresh working session against the seeded run ----
    const openRes = await request.post(
      `/api/runs/${RUN_ID}/gc-analysis/open`,
      { headers, data: {} },
    );
    expect(openRes.ok(), await openRes.text()).toBe(true);
    const open = await openRes.json();
    const conv = open.state.conversationId;
    const task = open.state.tasks.find(
      (t: any) => t.taskId === open.state.activeTaskId,
    );
    const action = task.actions.find(
      (a: any) => a.actionId === task.currentActionId,
    );
    const evidenceGet = async () =>
      (
        await request.get(
          `/api/agent/interactions/${conv}/working-analysis/evidence`,
          { headers },
        )
      ).json();
    const sessionGet = async () =>
      (
        await request.get(`/api/agent/interactions/${conv}/working-analysis`, {
          headers,
        })
      ).json();
    const peaksOf = (ev: any, id: string) =>
      (ev.traces.find((t: any) => t.id === id)?.peaks ?? []).map(
        (p: any) => p.rt_min,
      );
    const jobsKey = (s: any) =>
      JSON.stringify([s.jobs, s.desiredJobs, s.sourceFingerprints]);
    // `open` attaches to the deterministic conversation for (actor, run), so
    // the working session may already exist from an earlier run of this spec
    // or from manual preview use. Read its current version so the configure
    // edit is version-safe; a brand-new session starts at version 0.
    const existing = await sessionGet().catch(() => null);
    const expectedVersion =
      existing && typeof existing.version === "number" ? existing.version : 0;
    const opRes = await request.post(
      `/api/agent/interactions/${conv}/operations`,
      {
        headers,
        data: {
          taskId: task.taskId,
          actionId: action.actionId,
          expectedRevision: open.state.revision,
          requestId: "rtqa-e2e-" + Date.now(),
          intent: {
            operation: "update-working-analysis",
            expectedVersion,
            configuration: {
              standardSource: {
                source: {
                  measurementId: fixture.standard.measurementId,
                  analysisRunId: fixture.standard.analysisRunId,
                },
              },
              samples: fixture.samples.map((s: any) => ({
                id: s.id,
                label: s.label,
                source: {
                  measurementId: s.measurementId,
                  analysisRunId: s.analysisRunId,
                },
              })),
            },
          },
        },
      },
    );
    expect(opRes.ok(), await opRes.text()).toBe(true);

    // ---- Check 1: baseline coordinates; control beside the zoom tools ----
    const baselineEvidence = await evidenceGet();
    expect(closeTo(peaksOf(baselineEvidence, "__standard"), [
      30.0, 33.6, 35.1, 36.6,
    ])).toBe(true);
    expect(closeTo(peaksOf(baselineEvidence, "sample-rtqa-a"), [
      30.06, 33.8, 35.25, 36.7,
    ])).toBe(true);
    const baselineMatches = JSON.stringify(baselineEvidence.matches);
    const baselineSession = await sessionGet();
    record("baseline-measurements", "passed", {
      standardPeakRts: peaksOf(baselineEvidence, "__standard"),
      sampleAPeakRts: peaksOf(baselineEvidence, "sample-rtqa-a"),
      evidenceHash: baselineEvidence.evidenceHash,
    });

    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1440, height: 1000 },
      extraHTTPHeaders: headers,
    });
    await context.addInitScript(
      (actor) => {
        localStorage.setItem("cl.currentUserId", actor);
      },
      actor,
    );
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(
      `/runs/${RUN_ID}/analysis?agentConversation=${conv}&agentTask=${task.taskId}`,
    );
    await expect(page.getByTestId("gc-visual-analyzer")).toBeVisible({
      timeout: 90_000,
    });
    // Four traces × four measured peaks, all inside the default window.
    await expect(page.locator('circle[role="button"]')).toHaveCount(16, {
      timeout: 90_000,
    });
    const alignButton = page.getByTestId("gc-rt-align-standard");
    await expect(alignButton).toBeVisible();
    await expect(alignButton).toHaveText("Align standard to sample");
    // Beside the zoom tools: same action row as Zoom back / Reset zoom.
    const actionRow = alignButton.locator("xpath=..");
    await expect(
      actionRow.getByRole("button", { name: "Zoom back" }),
    ).toBeVisible();
    await expect(
      actionRow.getByRole("button", { name: "Reset zoom" }),
    ).toBeVisible();
    await page.screenshot({
      path: ARTIFACT_DIR + "/rt-alignment-01-baseline.png",
      fullPage: false,
    });
    record("control-beside-zoom-tools", "passed");

    const stdCircle = (peak: number) =>
      page.locator(
        `circle[aria-label^="${STD_LABEL_PREFIX}"][aria-label*=", peak ${peak},"]`,
      );
    const sampleACircle = (peak: number) =>
      page.locator(
        `circle[aria-label^="Sample RTQA-A (shrinks)"][aria-label*=", peak ${peak},"]`,
      );

    // ---- Check 2: pick two landmarks on the overlay (clicks) ----
    await alignButton.click();
    const panel = page.getByTestId("gc-rt-alignment-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("Sample RTQA-A");
    // Picking is visibly distinct from drag-to-zoom and names the sample.
    await expect(page.getByTestId("gc-rt-picking-note")).toContainText(
      /Select a standard peak/,
    );
    const originalPath = await page.getByTestId("gc-overlay-trace-__standard").getAttribute("d");
    // A person clicks the pointer's existing position. Locator.click() would
    // chase an apex that moved because its hover label wrapped above the SVG.
    async function clickLandmark(marker: Locator) {
      await marker.scrollIntoViewIfNeeded();
      const point = await marker.evaluate(circle => {
        const apex = circle as SVGCircleElement;
        const screen = new DOMPoint(apex.cx.baseVal.value, apex.cy.baseVal.value).matrixTransform(apex.getScreenCTM()!);
        return {x: screen.x, y: screen.y};
      });
      await page.mouse.move(point.x, point.y);
      await expect(page.locator('[data-landmark="hover"]')).toBeVisible();
      await page.mouse.click(point.x, point.y);
      await expect(marker).toHaveAttribute("aria-pressed", "true");
    }
    await clickLandmark(stdCircle(2));
    await expect(page.getByTestId("gc-rt-picking-note")).toContainText("Standard peak 2 selected");
    await clickLandmark(sampleACircle(2));
    const reference = page.getByTestId("gc-overlay-trace-__standard");
    await expect(reference).not.toHaveAttribute("d",originalPath!);
    await page.getByRole("button",{name:"Reset adjustment"}).click();
    await expect(reference).toHaveAttribute("d",originalPath!);
    await expect(stdCircle(2)).toHaveAttribute("aria-pressed","false");
    await stdCircle(2).click();
    await sampleACircle(2).click();
    const translated = await reference.getAttribute("d");
    await stdCircle(4).click();
    await expect(reference).toHaveAttribute("d",translated!);
    await sampleACircle(4).click();
    // The keyboard-accessible lists reflect the picked pairs.
    await expect(page.getByLabel("Anchor 1 standard peak")).toHaveValue("2");
    await expect(page.getByLabel("Anchor 1 sample peak")).toHaveValue("2");
    await expect(page.getByLabel("Anchor 2 standard peak")).toHaveValue("4");
    await expect(page.getByLabel("Anchor 2 sample peak")).toHaveValue("4");
    // Shrink fit: slope 29/30 → −3.33% scale; sample sits later than standard.
    await expect(
      page.getByTestId("gc-rt-alignment-preview-status"),
    ).toContainText(/scale ×0\.9667/);
    await expect(
      page.getByTestId("gc-rt-alignment-preview-status"),
    ).toContainText(/-3\.33%/);
    await expect(page.getByTestId("gc-rt-shift-summary")).toContainText(
      /sample later than standard/,
    );
    record("landmarks-picked-by-click", "passed");

    // ---- Check 3: third-peak fit check (no refit, residual 0) ----
    const fitCheck = page.getByTestId("gc-rt-third-peak-check");
    await expect(fitCheck).toContainText(/predicted 35\.25 min/);
    await expect(fitCheck).toContainText(/measured 35\.25 min/);
    await expect(fitCheck).toContainText(/residual 0 min/);
    // The out-of-bracket peak is marked as extrapolated, not silently fit.
    await expect(fitCheck).toContainText(/extrapolated/);
    await page.screenshot({
      path: ARTIFACT_DIR + "/rt-alignment-02-preview-third-peak.png",
      fullPage: false,
    });
    record("third-peak-fit-check", "passed");

    // ---- Check 4: toggle the original reference; zero scientific change ----
    const stdPeak4Cx = async () =>
      Number(await stdCircle(4).getAttribute("cx"));
    const alignedCx = await stdPeak4Cx();
    const previewToggle = page.getByLabel(
      "Preview alignment on the overlay",
    );
    await previewToggle.uncheck();
    await expect(page.getByTestId("gc-rt-picking-note")).toHaveCount(0);
    const originalCx = await stdPeak4Cx();
    expect(originalCx).not.toBe(alignedCx);
    // Cancelled preview: matches, integration jobs and measured values untouched.
    const duringPreview = await evidenceGet();
    expect(JSON.stringify(duringPreview.matches)).toBe(baselineMatches);
    const duringSession = await sessionGet();
    expect(jobsKey(duringSession)).toBe(jobsKey(baselineSession));
    expect(closeTo(peaksOf(duringPreview, "sample-rtqa-a"), [
      30.06, 33.8, 35.25, 36.7,
    ])).toBe(true);

    // Independent original-reference control: the ghost traces the standard at
    // measured times — identical to the standard drawing while the aligned
    // preview is off, distinct from it while the preview is back on. Purely
    // additive drawing: no evidence/session requests are made for it.
    const measuredRef = page.getByTestId("gc-rt-measured-reference");
    await measuredRef.check();
    const ghost = page.getByTestId("gc-overlay-measured-reference");
    await expect(ghost).toHaveCount(1);
    const standardPath = page.getByTestId("gc-overlay-trace-__standard");
    expect(await ghost.getAttribute("d")).toBe(
      await standardPath.getAttribute("d"),
    );
    await previewToggle.check();
    await expect(page.getByTestId("gc-rt-picking-note")).toBeVisible();
    expect(await stdPeak4Cx()).toBe(alignedCx);
    expect(await ghost.getAttribute("d")).not.toBe(
      await standardPath.getAttribute("d"),
    );
    await measuredRef.uncheck();
    await expect(ghost).toHaveCount(0);
    record("preview-cancel-zero-diff", "passed", {
      alignedCx,
      originalCx,
      matchesUnchanged: true,
      jobsUnchanged: true,
    });
    record("measured-reference-toggle", "passed", {
      ghostMatchesMeasuredPositionWhenPreviewOff: true,
      ghostDiffersFromAlignedDrawingWhenPreviewOn: true,
    });

    // ---- Check 5: zoomed evidence window is inverse-mapped for the reference ----
    const evidenceRequests: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/working-analysis/evidence"))
        evidenceRequests.push(r.url());
    });
    const plot = page.locator('svg[aria-label*="overlaid GC traces"]');
    // Earlier interactions (menu clicks, checkbox toggles) can scroll the
    // plot out of the viewport; raw mouse events need it on screen.
    await plot.scrollIntoViewIfNeeded();
    const viewport = page.viewportSize()!;
    const box = await plot.boundingBox();
    expect(
      box && box.y >= 0 && box.y + box.height <= viewport.height,
    ).toBe(true);
    // Drag across the anchor region on the displayed axis.
    await page.mouse.move(
      box!.x + box!.width * 0.55,
      box!.y + box!.height * 0.5,
    );
    await page.mouse.down();
    await page.mouse.move(
      box!.x + box!.width * 0.85,
      box!.y + box!.height * 0.5,
    );
    await page.mouse.up();
    await expect
      .poll(() => evidenceRequests.length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    const zoomedParams = new URL(evidenceRequests[evidenceRequests.length - 1]!)
      .searchParams;
    // The reference window rides along pre-inverse-mapped through the fit
    // (slope 29/30, intercept ≈1.32): display t → native (t − intercept)/slope.
    const refStart = Number(zoomedParams.get("refStartMin"));
    const refEnd = Number(zoomedParams.get("refEndMin"));
    expect(Number.isFinite(refStart) && Number.isFinite(refEnd)).toBe(true);
    expect(refEnd).toBeGreaterThan(refStart);
    // Sample traces keep the legacy display-window semantics: startMin is the
    // displayed minute, so it differs from the inverse-mapped reference start.
    expect(Number(zoomedParams.get("startMin"))).not.toBeCloseTo(refStart, 6);
    record("zoom-window-inverse-mapped", "passed", {
      url: evidenceRequests[evidenceRequests.length - 1],
      refStartMin: refStart,
      refEndMin: refEnd,
    });
    // Reset zoom returns to the full read (no window parameters).
    await page.getByRole("button", { name: "Reset zoom" }).click();
    await expect
      .poll(
        () => {
          const last = evidenceRequests[evidenceRequests.length - 1];
          return last && !new URL(last).searchParams.has("startMin")
            ? "full"
            : "windowed";
        },
        { timeout: 30_000 },
      )
      .toBe("full");

    // ---- Check 6: apply to Sample A only, with before/after summary ----
    // Pre-apply: no aligned-basis cells anywhere.
    expect(await page.getByTestId("gc-rt-aligned-cell").count()).toBe(0);
    await page
      .getByRole("button", {
        name: "Use alignment for provisional matches",
      })
      .click();
    await expect(panel).toHaveCount(0);
    const summary = page.getByTestId("gc-rt-applied-summary");
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(/Sample RTQA-A/);
    await expect(summary).toContainText(/unchanged/);
    // The edit landed server-side as one versioned working-analysis change.
    await expect
      .poll(
        async () => {
          const ev = await evidenceGet();
          return ev.matrix?.rows?.some((r: any) =>
            Object.values(r.cells).some(
              (c: any) => (c as any)?.matchBasis === "aligned-rt",
            ),
          )
            ? "aligned"
            : "pending";
        },
        { timeout: 60_000 },
      )
      .toBe("aligned");
    const appliedEvidence = await evidenceGet();
    const appliedSession = await sessionGet();
    const sampleA = appliedSession.configuration.samples.find(
      (s: any) => s.id === "sample-rtqa-a",
    );
    expect(sampleA.alignment.transform.slope).toBeCloseTo(29 / 30, 9);
    expect(sampleA.alignment.anchors).toHaveLength(2);
    // Unrelated samples and the shared standard are untouched.
    expect(
      appliedSession.configuration.samples
        .filter((s: any) => s.id !== "sample-rtqa-a")
        .every((s: any) => !s.alignment),
    ).toBe(true);
    expect(appliedSession.configuration.standardSource).toBeTruthy();
    expect(closeTo(peaksOf(appliedEvidence, "__standard"), [
      30.0, 33.6, 35.1, 36.6,
    ])).toBe(true);
    expect(closeTo(peaksOf(appliedEvidence, "sample-rtqa-a"), [
      30.06, 33.8, 35.25, 36.7,
    ])).toBe(true);
    // Integration jobs were not created or changed by the apply.
    expect(jobsKey(appliedSession)).toBe(jobsKey(baselineSession));
    // Aligned-basis cells carry their provenance in the table.
    const alignedCells = page.getByTestId("gc-rt-aligned-cell");
    await expect(alignedCells.first()).toBeVisible({ timeout: 60_000 });
    await expect(alignedCells.first()).toContainText(/aligned basis/);
    // Bracket policy (M3/M4): the 30.00 min reference peak sits outside the
    // anchor bracket [33.60, 36.60] and keeps the ordinary native-RT rule;
    // its matched cell is labelled native basis, never aligned basis.
    const nativeCells = page.getByTestId("gc-rt-native-basis-cell");
    await expect(nativeCells.first()).toBeVisible({ timeout: 60_000 });
    await expect(nativeCells).toHaveCount(1);
    // The apply summary reports the actual matrix change, not just the
    // anchor re-pairings: reference peak 2 was unresolved on native RT and
    // is newly matched through the alignment expectation.
    await expect(summary).toContainText(
      /Matrix changes: Reference peak 2: unresolved → sample peak 2 \(newly matched\)/,
    );
    await page.screenshot({
      path: ARTIFACT_DIR + "/rt-alignment-03-applied.png",
      fullPage: false,
    });
    record("apply-one-sample", "passed", {
      slope: sampleA.alignment.transform.slope,
      intercept: sampleA.alignment.transform.intercept,
      evidenceHash: appliedEvidence.evidenceHash,
      alignedCellCount: await alignedCells.count(),
      nativeBasisCellCount: await nativeCells.count(),
      bracketPolicy: sampleA.alignment.bracketPolicy,
    });

    // ---- Check 7: reopen reproduces the alignment and its matches ----
    await page.reload();
    await expect(page.getByTestId("gc-visual-analyzer")).toBeVisible({
      timeout: 90_000,
    });
    await expect(page.locator('circle[role="button"]')).toHaveCount(16, {
      timeout: 90_000,
    });
    const reopenedEvidence = await evidenceGet();
    expect(JSON.stringify(reopenedEvidence.matches)).toBe(
      JSON.stringify(appliedEvidence.matches),
    );
    expect(reopenedEvidence.evidenceHash).toBe(appliedEvidence.evidenceHash);
    await expect(page.getByTestId("gc-rt-aligned-cell").first()).toBeVisible({
      timeout: 60_000,
    });
    // The retained alignment is inspectable and pre-filled from its anchors.
    await page
      .locator('summary[aria-label="Options for Sample RTQA-A (shrinks)"]')
      .first()
      .click();
    await page
      .locator("details[open]")
      .getByRole("button", { name: "Align retention times…" })
      .click();
    const reopenedPanel = page.getByTestId("gc-rt-alignment-panel");
    await expect(reopenedPanel).toContainText(/Applied/);
    await expect(page.getByLabel("Anchor 1 standard peak")).toHaveValue("2");
    await expect(page.getByLabel("Anchor 1 sample peak")).toHaveValue("2");
    await expect(page.getByLabel("Anchor 2 standard peak")).toHaveValue("4");
    await expect(page.getByLabel("Anchor 2 sample peak")).toHaveValue("4");
    await page.getByRole("button", { name: "Close alignment panel" }).click();
    record("reopen-reproduces", "passed", {
      evidenceHash: reopenedEvidence.evidenceHash,
    });

    // ---- Check 8: a second sample aligns with the same landmarks ----
    await page
      .locator('summary[aria-label="Options for Sample RTQA-B (stretches)"]')
      .first()
      .click();
    await page
      .locator("details[open]")
      .getByRole("button", { name: "Align retention times…" })
      .click();
    const panelB = page.getByTestId("gc-rt-alignment-panel");
    await expect(panelB).toContainText("Sample RTQA-B");
    // Keyboard-accessible lists: stretch fit through the same standard peaks.
    await page.getByLabel("Anchor 1 standard peak").selectOption("2");
    await page.getByLabel("Anchor 1 sample peak").selectOption("2");
    await page.getByLabel("Anchor 2 standard peak").selectOption("4");
    await page.getByLabel("Anchor 2 sample peak").selectOption("4");
    await expect(
      page.getByTestId("gc-rt-alignment-preview-status"),
    ).toContainText(/scale ×1\.1/);
    await expect(
      page.getByTestId("gc-rt-alignment-preview-status"),
    ).toContainText(/\(10%\)/);
    // Held-out prediction for sample B is 35.35 with residual 0.
    await expect(page.getByTestId("gc-rt-third-peak-check")).toContainText(
      /predicted 35\.35 min/,
    );
    await expect(page.getByTestId("gc-rt-third-peak-check")).toContainText(
      /residual 0 min/,
    );
    await page
      .getByRole("button", {
        name: "Use alignment for provisional matches",
      })
      .click();
    await expect(panelB).toHaveCount(0);
    await expect
      .poll(
        async () => {
          const ev = await evidenceGet();
          return ev.matrix?.rows?.some((r: any) =>
            Object.values(r.cells).some(
              (c: any) => (c as any)?.matchBasis === "aligned-rt",
            ),
          )
            ? "aligned"
            : "pending";
        },
        { timeout: 60_000 },
      )
      .toBe("aligned");
    const twoSampleEvidence = await evidenceGet();
    const twoSampleSession = await sessionGet();
    const sampleB = twoSampleSession.configuration.samples.find(
      (s: any) => s.id === "sample-rtqa-b",
    );
    expect(sampleB.alignment.transform.slope).toBeCloseTo(1.1, 9);
    // Sample A's alignment survived; sample C is still untouched.
    expect(
      twoSampleSession.configuration.samples.find(
        (s: any) => s.id === "sample-rtqa-a",
      ).alignment.transform.slope,
    ).toBeCloseTo(29 / 30, 9);
    expect(
      twoSampleSession.configuration.samples.find(
        (s: any) => s.id === "sample-rtqa-c",
      ).alignment,
    ).toBeUndefined();
    expect(closeTo(peaksOf(twoSampleEvidence, "__standard"), [
      30.0, 33.6, 35.1, 36.6,
    ])).toBe(true);
    record("second-sample-own-pairing", "passed", {
      slopeB: sampleB.alignment.transform.slope,
    });

    // ---- Check 9: clear is isolated to the selected sample ----
    await page
      .locator('summary[aria-label="Options for Sample RTQA-B (stretches)"]')
      .first()
      .click();
    await page
      .locator("details[open]")
      .getByRole("button", { name: "Align retention times…" })
      .click();
    await page.getByRole("button", { name: "Reset adjustment" }).click();
    await page.getByRole("button", { name: "Close alignment panel" }).click();
    await expect
      .poll(
        async () => {
          const s = await sessionGet();
          return s.configuration.samples.find(
            (x: any) => x.id === "sample-rtqa-b",
          ).alignment
            ? "still"
            : "cleared";
        },
        { timeout: 60_000 },
      )
      .toBe("cleared");
    const clearedSession = await sessionGet();
    expect(
      clearedSession.configuration.samples.find(
        (s: any) => s.id === "sample-rtqa-a",
      ).alignment.transform.slope,
    ).toBeCloseTo(29 / 30, 9);
    expect(
      clearedSession.configuration.samples.find(
        (s: any) => s.id === "sample-rtqa-c",
      ).alignment,
    ).toBeUndefined();
    // The applied summary for B was cleared with it; the run stays readable.
    expect(
      await page.getByTestId("gc-rt-applied-summary").isVisible(),
    ).toBe(false);
    record("clear-isolated", "passed");

    // ---- Check 10: the frozen save must SUCCEED, and the frozen records must
    // distinguish measured from alignment-expected retention times. The earlier
    // best-effort variant masked a schema rejection ("Unknown property:
    // matchBasis") as a recorded outcome; this check now fails the journey on
    // any save failure and reads the frozen records back through the API. ----
    const saveButton = page.getByRole("button", { name: /Save analysis/ });
    await expect(saveButton).toBeVisible({ timeout: 60_000 });
    await saveButton.click();
    await expect(page.getByText(/Analysis saved/)).toBeVisible({
      timeout: 120_000,
    });
    const alerts = (await page.getByRole("alert").allInnerTexts()).join(" ");
    expect(alerts).not.toMatch(/GC save failed|Unknown property/i);
    // Reopen in the page: the frozen inspector labels the aligned cell with
    // its basis, the alignment-expected time and the measured time.
    await page.getByText("Inspect saved values").click();
    const frozenTable = page.getByLabel("Exact analysis values to save");
    await expect(frozenTable).toBeVisible();
    await expect(frozenTable).toContainText(
      /aligned basis · expected 35\.25 min · measured 35\.25 min/,
    );
    // Frozen read-back through the API: the saved report list carries the
    // aligned-cell count, and the JSON export keeps both RTs per cell.
    const viewRes = await request.get(`/api/runs/${RUN_ID}/gc-analysis`, {
      headers,
    });
    expect(viewRes.ok(), await viewRes.text()).toBe(true);
    const view = await viewRes.json();
    // listGcReports order is store-iteration order; pick this run's report —
    // the newest saved report carrying aligned cells — so earlier saves in
    // the same preview store can never shadow the one under test.
    const alignedReports = (view.reports ?? []).filter(
      (r: any) => r.available === true && Number(r.alignedCells) > 0,
    );
    const report = alignedReports.reduce(
      (best: any, r: any) =>
        !best || String(r.createdAt ?? "") > String(best.createdAt ?? "") ? r : best,
      null,
    );
    expect(report, "a saved report with aligned cells").toBeTruthy();
    const jsonRes = await request.get(
      `/api/runs/${RUN_ID}/gc-reports/${report.ref.id}/download?format=json`,
      { headers },
    );
    expect(jsonRes.ok(), await jsonRes.text()).toBe(true);
    const frozen = await jsonRes.json();
    const comparisonRows: any[] = frozen.comparison.matrix.rows;
    // Frozen comparison rows are keyed by standard peak index; the held-out
    // compound (standard 35.10 min) is the row whose aligned expectation is
    // 35.25 min.
    const rowA = comparisonRows.find(
      (r) =>
        Math.abs(Number(r.cells["sample-rtqa-a"]?.alignedExpectedRtMin) - 35.25) <
        1e-9,
    );
    expect(rowA, "held-out reference-peak row").toBeTruthy();
    const cellA = rowA.cells["sample-rtqa-a"];
    expect(cellA.matchBasis).toBe("aligned-rt");
    expect(cellA.alignedExpectedRtMin).toBeCloseTo(35.25, 6);
    // The measured retention time is never rewritten: it stays the measured value.
    expect(cellA.rt_min).toBeCloseTo(35.25, 6);
    // The out-of-bracket reference peak keeps the native basis on the frozen
    // record: matched on the ordinary native rule, no alignment expectation.
    const nativeRow = comparisonRows.find(
      (r) => r.cells["sample-rtqa-a"]?.matchBasis === "standard-rt",
    );
    expect(nativeRow, "out-of-bracket native-basis row").toBeTruthy();
    expect(nativeRow.cells["sample-rtqa-a"].alignedExpectedRtMin).toBeUndefined();
    expect(nativeRow.cells["sample-rtqa-a"].rt_min).toBeCloseTo(30.06, 6);
    const nativeReportRow = frozen.report.rows.find(
      (r: any) => r.standardPeak === nativeRow.standardPeak,
    );
    expect(nativeReportRow.cells["sample-rtqa-a"].matchBasis).toBe(
      "standard-rt",
    );
    // The unaligned sample on the same frozen record carries no basis.
    expect(rowA.cells["sample-rtqa-c"].matchBasis).toBeUndefined();
    // The report layer mirrors the provenance, and the list count matches it.
    const reportRow = frozen.report.rows.find(
      (r: any) => r.standardPeak === rowA.standardPeak,
    );
    expect(reportRow.cells["sample-rtqa-a"].matchBasis).toBe("aligned-rt");
    expect(reportRow.cells["sample-rtqa-a"].alignedExpectedRtMin).toBeCloseTo(
      35.25,
      6,
    );
    expect(reportRow.cells["sample-rtqa-a"].rtMin).toBeCloseTo(35.25, 6);
    // The frozen report summary states the alignment-expected basis count.
    expect(frozen.report.summary).toMatch(
      /\d+ cell\(s\) matched on an alignment-expected retention-time basis; measured retention times are unchanged\./,
    );
    const alignedCount = comparisonRows.reduce(
      (n, r) =>
        n +
        Object.values(r.cells).filter(
          (c: any) => c.matchBasis === "aligned-rt",
        ).length,
      0,
    );
    expect(Number(report.alignedCells)).toBe(alignedCount);
    record("frozen-save", "passed", {
      reportId: report.ref.id,
      alignedCells: alignedCount,
      inspectorDistinguishesMeasuredAndExpected: true,
      measuredRtUnchanged: true,
    });

    // ---- Final invariants ----
    expect(errors, "no page errors during the journey").toEqual([]);
    const finalSession = await sessionGet();
    expect(jobsKey(finalSession)).toBe(jobsKey(baselineSession));
    await page.screenshot({
      path: ARTIFACT_DIR + "/rt-alignment-04-final.png",
      fullPage: false,
    });
    writeFileSync(
      ARTIFACT_DIR + "/rt-alignment-proof.json",
      JSON.stringify(
        {
          runId: RUN_ID,
          actor,
          conversationId: conv,
          taskId: task.taskId,
          checks,
          baseline: {
            standardPeakRts: peaksOf(baselineEvidence, "__standard"),
            sampleAPeakRts: peaksOf(baselineEvidence, "sample-rtqa-a"),
            evidenceHash: baselineEvidence.evidenceHash,
          },
          applied: {
            sampleASlope: sampleA.alignment.transform.slope,
            sampleAIntercept: sampleA.alignment.transform.intercept,
            sampleBSlope: sampleB.alignment.transform.slope,
            evidenceHash: appliedEvidence.evidenceHash,
            reopenedEvidenceHash: reopenedEvidence.evidenceHash,
          },
          pageErrors: errors,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    await context.close();
  });
});