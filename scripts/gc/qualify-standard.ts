/** Real browser -> native working owner -> real Git/decoder/Python -> overlay.
 * Disposable synthetic data only. Never opens a live app/configuration lane. */
import {experienceProbe,experienceCampaign} from '../qualification/experienceProbe.js';
import {qualifyScientistExperience} from '../../server/src/agent-runtime/ScientistExperience.js';
import {contentHash} from '../../server/src/revisions/RecordRevisionService.js';
import { chromium } from "playwright";
import { createRequire } from "node:module";
import { mkdir, writeFile, lstat, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve, dirname } from "node:path";
import { gcVisualHarness } from "../../server/src/contracts/gcVisualHarness.js";
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--output")
  throw new Error("Usage: qualify-standard.ts --output NEW_DIRECTORY");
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
  const campaign=await experienceCampaign(f.ctx,'gc-evidence-first');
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
    `import React from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter}from'react-router-dom';import{AgentTaskProvider}from'@gc/agent/AgentTaskProvider';import{OpenTabsProvider}from'@gc/shared/shell/OpenTabsContext';import{GcWorkingStandardReview}from'@gc/run/gc/working/GcWorkingStandardReview';createRoot(document.getElementById('root')).render(<BrowserRouter><OpenTabsProvider userId="USR-CONTRACT"><AgentTaskProvider><GcWorkingStandardReview runId="RUN-GCA-TEST"/></AgentTaskProvider></OpenTabsProvider></BrowserRouter>);`,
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
  const probe=await experienceProbe(page);
  await page.goto(base);
  const draftsBefore = (await f.ctx.store.list({ kind: "form-draft" })).length,
    standardsBefore = (
      await f.ctx.store.list({ kind: "gc-annotated-standard" })
    ).length;
  await page
    .getByRole("button", { name: "Choose GC folder", exact: true })
    .click();
  await page
    .getByRole("checkbox", { name: "SAMPLE-01.D", exact: true })
    .check();
  const acquisitionStarted=Date.now();
  await page.getByRole("button", { name: "Add selected folders" }).click();
  await page
    .locator('path[data-testid="gc-overlay-trace-__standard"]')
    .waitFor({ timeout: 90000 });
  report.rawTraceShown = true;report.firstTraceMs=Date.now()-acquisitionStarted;
  const conversation = () =>
    new URL(page.url()).searchParams.get("agentConversation")!;
  const session = async () => {
    const r = await f.app.inject(
      "/api/agent/interactions/" + conversation() + "/working-analysis",
    );
    if (r.statusCode !== 200) throw new Error(r.body);
    return r.json();
  };
  const waitSession = async (test: (s: any) => boolean) => {
    const end = Date.now() + 180000;
    while (Date.now() < end) {
      const s = await session();
      if (test(s)) return s;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(
      "Working state timed out: " + JSON.stringify(await session()),
    );
  };
  await page.getByRole("button", { name: "Integrate", exact: true }).click();
  const first = await waitSession((s) => !!s.selectedResults?.__standard);
  report.analyticalCompletionMs=Date.now()-acquisitionStarted;
  await page.locator('section[aria-label="Standard peak identities"] tbody tr').first().waitFor();
  report.firstUsefulTableMs=Date.now()-acquisitionStarted;
  await page
    .getByRole("button", { name: "Re-integrate", exact: true })
    .waitFor();
  await page.getByLabel("Standard actions", { exact: true }).click();
  await page
    .getByRole("button", {
      name: "Integration settings, regional events and splits",
    })
    .click();
  const settings = page.getByRole("dialog", {
    name: "Standard integration settings",
  });
  await settings
    .getByLabel("Expected peak width (s)", { exact: true })
    .fill("10");
  await settings
    .getByRole("button", { name: "Apply and re-integrate" })
    .click();
  const second = await waitSession(
    (s) =>
      s.selectedResults?.__standard?.analysisRunId &&
      s.selectedResults.__standard.analysisRunId !==
        first.selectedResults.__standard.analysisRunId,
  );
  await page
    .getByLabel("Reference library", { exact: true })
    .selectOption("restek-35077");
  await waitSession(
    (s) => s.configuration.review?.libraryId === "restek-35077",
  );
  await page.getByLabel("Actions for peak 1", { exact: true }).click();
  await page
    .getByRole("button", {
      name: "Edit identity, label and confidence",
      exact: true,
    })
    .first()
    .click();
  const identity = page.getByRole("dialog", { name: "Edit peak 1 identity" });
  await identity
    .getByLabel("Reference compound", { exact: true })
    .selectOption({ index: 1 });
  await identity
    .getByLabel("Peak display label", { exact: true })
    .fill("Synthetic reference identity");
  await identity
    .getByLabel("Identity confidence", { exact: true })
    .selectOption("provisional");
  await identity
    .getByLabel("Evidence or interpretation")
    .fill(
      "Scientist-selected identity for this synthetic UI qualification; not a validated assignment.",
    );
  await identity.getByRole("button", { name: "Apply identity" }).click();
  await waitSession(
    (s) =>
      !!s.domainState?.standardDrafts?.[
        second.selectedResults.__standard.analysisRunId
      ]?.assignments.length,
  );
  await page.getByLabel("Peak table actions", { exact: true }).click();
  await page
    .getByRole("button", {
      name: "Unavailable components and unresolved peaks",
    })
    .click();
  const missing = page.getByRole("dialog", { name: "Unavailable components" });
  await missing
    .getByLabel("Reason for any unnamed measured peaks")
    .fill("Other synthetic features remain unresolved in this qualification.");
  await missing.getByRole("button", { name: "Apply reasons" }).click();
  await missing.waitFor({ state: "hidden" });
  if (
    (await f.ctx.store.list({ kind: "form-draft" })).length !== draftsBefore ||
    (await f.ctx.store.list({ kind: "gc-annotated-standard" })).length !==
      standardsBefore
  )
    throw new Error("A working edit published scientific evidence.");
  report.trials = Object.values((await session()).jobs).length;
  await page.screenshot({
    path: join(output, "standard-desktop.png"),
    fullPage: true,
  });
  report.viewports = [];
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const dimensions = await page.evaluate(() => ({
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    if (dimensions.scroll > width + 1)
      throw new Error("Page overflow: " + JSON.stringify(dimensions));
    report.viewports.push(dimensions);
    await page.screenshot({
      path: join(output, "standard-" + width + ".png"),
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1560, height: 1120 });
  await page
    .getByRole("button", { name: "Save standard", exact: true })
    .click();
  const saveStarted=Date.now();
  const final = page.getByRole("dialog", { name: "Confirm standard meaning" });
  await final.waitFor({ timeout: 120000 });
  if (
    (await f.ctx.store.list({ kind: "gc-annotated-standard" })).length !==
    standardsBefore
  )
    throw new Error("Final review preview adopted a standard.");
  await page.screenshot({
    path: join(output, "final-scientific-review.png"),
    fullPage: true,
  });
  await final
    .getByRole("button", { name: "Save standard", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Compare multiple samples", exact: true })
    .waitFor({ timeout: 120000 });
  await page
    .getByRole("button", { name: "Compare multiple samples", exact: true })
    .click();
  report.saveMs=Date.now()-saveStarted;
  const current = await f.app.inject("/api/agent/chat-tasks/" + conversation());
  if (current.statusCode !== 200) throw new Error(current.body);
  const state = current.json().state,
    task = state.tasks.find((t: any) => t.taskId === state.activeTaskId),
    action = task?.actions.find(
      (a: any) => a.actionId === task.currentActionId,
    );
  if (
    action?.adapterId !== "gc-analysis" ||
    !action.workingValues.fields["analysis.annotatedStandardRef"]
  )
    throw new Error("Continuation lost the standard version.");
  report.savedStandard =
    action.workingValues.fields["analysis.annotatedStandardRef"];
  report.originalTask = task.taskId;
  report.scientificDrafts =
    (await f.ctx.store.list({ kind: "form-draft" })).length - draftsBefore;
  report.newStandards =
    (await f.ctx.store.list({ kind: "gc-annotated-standard" })).length -
    standardsBefore;
  const adopted=await f.ctx.store.get(report.savedStandard.id),catalog=await f.app.inject('/api/runs/RUN-GCA-TEST/gc-analysis');
  if(catalog.statusCode!==200)throw new Error('Cannot reopen the saved standard through its native API.');
  const reopened=catalog.json().annotatedStandards.find((s:any)=>s.ref.id===report.savedStandard.id);
  if(!reopened)throw new Error('The saved standard is absent from its native readback.');
  if(contentHash(reopened.payload)!==contentHash(Object.fromEntries(Object.keys(reopened.payload).map(k=>[k,(adopted!.payload as any)[k]]))))throw new Error('Native standard readback changed adopted values.');
  const valuesHash=contentHash(reopened.payload);probe.record({kind:'committed',atMs:Date.now(),valuesHash});probe.record({kind:'exported',atMs:Date.now(),valuesHash:contentHash(reopened.payload)});
  const proof={version:1 as const,component:'gc-review',contractVersion:'evidence-v2',observations:probe.observations.sort((a,b)=>a.atMs-b.atMs)};
  report.experience=qualifyScientistExperience(f.ctx,proof);report.experienceEvidence=proof;
  if(report.experience.confirmations!==1)throw new Error('Unexpected standard confirmation count.');
  await writeFile(join(output,'scientist-experience.json'),JSON.stringify(proof,null,2));
  report.browserVersion=browser.version();report.checks=['real-decoder-and-runner','native-standard-adoption','one-scientific-confirmation','continuation-pins-standard','native-standard-metadata-readback'];
  report.phase=6;
  report.errors = errors;
  if (errors.length) throw new Error(errors.join("\n"));
  await campaign.finish(report,['native-standard-continuation']);
  report.status="passed";

} catch (error) {
  report.status="failed";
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
