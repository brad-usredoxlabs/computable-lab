/** Real browser -> native working owner -> real Git/decoder/Python -> overlay.
 * Disposable synthetic data only. Never opens a live app/configuration lane. */
import { chromium } from "playwright";
import { createRequire } from "node:module";
import { mkdir, writeFile, lstat, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve, dirname } from "node:path";
import { gcVisualHarness } from "../../server/src/contracts/gcVisualHarness.js";
const args = process.argv.slice(2);
if (
  ![2, 4].includes(args.length) ||
  args[0] !== "--output" ||
  (args.length === 4 && args[2] !== "--samples")
)
  throw new Error(
    "Usage: qualify-visual.ts --output NEW_DIRECTORY [--samples 2..10]",
  );
const initialSamples = Number(args[3] ?? 10);
if (
  !Number.isInteger(initialSamples) ||
  initialSamples < 2 ||
  initialSamples > 10
)
  throw new Error("Choose 2 to 10 initial samples.");
const output = resolve(args[1]!);
await lstat(output).then(
  () => {
    throw new Error("Output already exists");
  },
  (error) => {
    if (error.code !== "ENOENT") throw error;
  },
);
await mkdir(output);
const root = fileURLToPath(new URL("../../", import.meta.url)),
  fromApp = createRequire(join(root, "app/package.json"));
const dependencyRoot = await realpath(join(root, "app/node_modules"));
const { createServer } = await import(
    join(dirname(fromApp.resolve("vite/package.json")), "dist/node/index.js")
  ),
  react = (await import(fromApp.resolve("@vitejs/plugin-react"))).default;
const f = await gcVisualHarness();
let vite: any, browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const report: any = {
    version: 1,
    status: "failed",
    scope:
      "Synthetic real-runner browser qualification, not chromatographic method validation",
    startedAt: new Date().toISOString(),
  },
  errors: string[] = [];
try {
  await f.app.listen({ port: 0, host: "127.0.0.1" });
  const apiPort = (f.app.server.address() as { port: number }).port;
  const frontend = join(f.root, "visual-browser");
  await mkdir(frontend);
  await writeFile(
    join(frontend, "index.html"),
    '<html><head><title>GC visual qualification</title></head><body style="margin:0;font-family:system-ui;background:#f7f9fc"><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>',
  );
  await writeFile(
    join(frontend, "main.tsx"),
    `import React from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter}from'react-router-dom';import{AgentTaskProvider}from'@gc/agent/AgentTaskProvider';import{OpenTabsProvider}from'@gc/shared/shell/OpenTabsContext';import{GcWorkingAnalyzer}from'@gc/run/gc/working/GcWorkingAnalyzer';createRoot(document.getElementById('root')).render(<BrowserRouter><OpenTabsProvider userId="USR-CONTRACT"><AgentTaskProvider><GcWorkingAnalyzer runId="RUN-GCA-TEST"/></AgentTaskProvider></OpenTabsProvider></BrowserRouter>);`,
  );
  vite = await createServer({
    root: frontend,
    configFile: false,
    cacheDir: join(f.root, "vite-cache"),
    plugins: [react()],
    resolve: {
      alias: {
        "@gc": join(root, "app/src"),
        "react/jsx-runtime": fromApp.resolve("react/jsx-runtime"),
        "react/jsx-dev-runtime": fromApp.resolve("react/jsx-dev-runtime"),
        react: fromApp.resolve("react"),
        "react-dom/client": fromApp.resolve("react-dom/client"),
        "react-dom": fromApp.resolve("react-dom"),
        "react-router-dom": fromApp.resolve("react-router-dom"),
      },
      dedupe: ["react", "react-dom", "react-router-dom"],
    },
    server: {
      port: 0,
      host: "127.0.0.1",
      fs: {
        allow: [
          root,
          f.root,
          dependencyRoot,
          await realpath(join(root, "node_modules")),
        ],
      },
      proxy: { "/api": `http://127.0.0.1:${apiPort}` },
    },
  });
  await vite.listen();
  const port = (vite.httpServer.address() as { port: number }).port,
    base = `http://127.0.0.1:${port}`;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1560, height: 1120 },
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page
    .getByLabel("Reference standard")
    .selectOption(
      "reviewed:" + String((f.standard.annotatedStandardRef as any).id),
    );
  await page.getByRole("button", { name: "Choose sample folders" }).click();
  for (let i = 1; i <= initialSamples; i++)
    await page
      .getByRole("checkbox", {
        name: `SAMPLE-${String(i).padStart(2, "0")}.D`,
        exact: true,
      })
      .check();
  await page.getByRole("button", { name: "Add selected folders" }).click();
  const started = Date.now();
  await page
    .getByRole("button", { name: `Analyze ${initialSamples} samples` })
    .click();
  await page
    .getByRole("heading", { name: "Chromatograms", exact: true })
    .waitFor();
  await page.waitForFunction(
    () =>
      [
        ...document.querySelectorAll('path[data-testid^="gc-overlay-trace-"]'),
      ].some(
        (p) =>
          p.getAttribute("data-testid") !== "gc-overlay-trace-__standard" &&
          !!p.getAttribute("d"),
      ),
    {},
    { timeout: 120000 },
  );
  report.firstSampleTraceMs = Date.now() - started;
  console.log("First trace visible", report.firstSampleTraceMs);
  const conversation = () =>
    new URL(page.url()).searchParams.get("agentConversation")!;
  const session = async () => {
    const response = await f.app.inject(
      "/api/agent/interactions/" + conversation() + "/working-analysis",
    );
    if (response.statusCode !== 200) throw new Error(response.body);
    return response.json();
  };
  const waitSession = async (test: (s: any) => boolean) => {
    const end = Date.now() + 480000;
    let last = "";
    while (Date.now() < end) {
      const s = await session();
      const progress = JSON.stringify(
        Object.values(s.jobs ?? {}).map((j: any) => [
          j.sampleId,
          j.status,
          j.error,
        ]),
      );
      if (progress !== last) {
        console.log("Progress", progress);
        last = progress;
      }
      if (Object.values(s.jobs ?? {}).some((j: any) => j.status === "failed"))
        throw new Error("Integration failed: " + progress);
      if (s && test(s)) return s;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("Timed out waiting for the retained working session");
  };
  const firstRead = await session();
  report.rawVisibleBeforeCompletion =
    Object.keys(firstRead.selectedResults).length < initialSamples;
  const ten = await waitSession(
    (s) => Object.keys(s.selectedResults).length === initialSamples,
  );
  report.initialSampleRunIds = Object.values(ten.selectedResults).map(
    (r: any) => r.analysisRunId,
  );
  await page.getByRole("button", { name: "Add sample folders" }).click();
  for (let i = 11; i <= 12; i++)
    await page
      .getByRole("checkbox", { name: `SAMPLE-${i}.D`, exact: true })
      .check();
  await page.getByRole("button", { name: "Add selected folders" }).click();
  const twelve = await waitSession(
    (s) => Object.keys(s.selectedResults).length === initialSamples + 2,
  );
  if (
    !report.initialSampleRunIds.every((id: string) =>
      Object.values(twelve.selectedResults).some(
        (r: any) => r.analysisRunId === id,
      ),
    )
  )
    throw new Error("Adding samples replaced an earlier integration");
  await page.waitForFunction(
    (expected) =>
      document.querySelectorAll('path[data-testid^="gc-overlay-trace-"]')
        .length === expected,
    initialSamples + 3,
    { timeout: 120000 },
  );
  const plot = page.getByRole("img");
  if ((await plot.count()) !== 1)
    throw new Error("Expected one shared overlay plot");
  report.traceCount = await page
    .locator('path[data-testid^="gc-overlay-trace-"]')
    .count();
  report.sampleColors = await page
    .locator(
      'path[data-testid^="gc-overlay-trace-"]:not([data-testid="gc-overlay-trace-__standard"])',
    )
    .evaluateAll((paths) => paths.map((p) => p.getAttribute("stroke")));
  if (new Set(report.sampleColors).size !== initialSamples + 2)
    throw new Error("Sample colors collide");
  const include = page
    .locator(".gc-visual__matrix tbody input[type=checkbox]")
    .first();
  await include.uncheck();
  await waitSession((s) => s.configuration.excludedStandardPeaks?.length === 1);
  const id = twelve.configuration.samples[0].id,
    old = twelve.selectedResults[id].analysisRunId;
  await page
    .getByLabel("Options for SAMPLE-01.D", { exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Integration settings", exact: true })
    .click();
  const width = page.getByLabel("Expected peak width (s)", { exact: true });
  await width.fill("13");
  await page.getByRole("button", { name: "Apply and re-integrate" }).click();
  const newer = await waitSession(
    (s) =>
      s.selectedResults[id]?.analysisRunId &&
      s.selectedResults[id].analysisRunId !== old,
  );
  report.reintegratedRunId = newer.selectedResults[id].analysisRunId;
  await page.getByLabel("Chromatogram options").click();
  await page.getByRole("button", { name: "Normalize trace heights" }).click();
  await waitSession(
    (s) => s.configuration.display?.normalization === "normalized",
  );
  await page.getByRole("button", { name: "Save analysis", exact: true }).click();
  await page.getByRole("dialog",{name:"Save this GC analysis"}).waitFor({timeout:120000});
  const reviewed=await page.getByRole("table",{name:"Exact analysis values to save"}).innerText();
  await page.screenshot({path:join(output,"final-scientific-review.png"),fullPage:true});
  await page.getByRole("button",{name:"Save analysis",exact:true}).last().click();
  await page
    .getByRole("heading", { name: "Saved analysis", exact: true })
    .waitFor({ timeout: 120000 });
  await page.screenshot({
    path: join(output, `overlay-${initialSamples + 2}-samples.png`),
    fullPage: true,
  });
  const saved = await session();
  await page.reload();
  await page
    .getByRole("heading", { name: "Chromatograms", exact: true })
    .waitFor({ timeout: 120000 });
  const restored = await session();
  if (
    JSON.stringify(restored.selectedResults) !==
    JSON.stringify(saved.selectedResults)
  )
    throw new Error("Reload changed selected integrations");
  report.initialSamples = initialSamples;
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({
      path: join(output, `overlay-${width}px.png`),
      fullPage: true,
    });
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      )
    )
      throw new Error("Page overflows at " + width + "px");
  }
  report.status = "passed";
  report.state = restored.state;
  const reports=await f.ctx.store.list({kind:'gc-analysis-report'});
  if(reports.length!==1)throw new Error('Expected one coherent final analysis report.');
  const payload=reports[0]!.payload as any;
  const exported=await f.app.inject('/api/runs/RUN-GCA-TEST/gc-reports/'+payload.id+'/download?format=json');
  if(exported.statusCode!==200||exported.json().report.evidenceHash!==payload.evidenceHash)throw new Error('The saved export does not match the accepted report.');
  await page.getByText('Inspect saved values',{exact:true}).click();
  const retained=await page.getByRole('table',{name:'Exact analysis values to save'}).innerText();
  if(retained!==reviewed)throw new Error('Final saved values differ from the scientific review.');
  report.savedReports=reports.length;
  report.decisionHash=payload.adoption.decisionHash;
  report.reportId=payload.id;
  report.exactReviewAfterReload=true;
  report.phase=5;
  report.errors = errors;
  if (errors.length) throw new Error(errors.join("\n"));
} catch (error) {
  report.error = (error as Error).stack;
  report.errors = errors;
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) {
    report.url = page.url();
    await page
      .screenshot({ path: join(output, "failure.png"), fullPage: true })
      .catch(() => {});
    report.body = await page
      .locator("body")
      .innerText()
      .catch(() => "");
  }
  throw error;
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
  await browser?.close();
  await vite?.close();
  await f.close();
}
console.log(JSON.stringify(report, null, 2));
