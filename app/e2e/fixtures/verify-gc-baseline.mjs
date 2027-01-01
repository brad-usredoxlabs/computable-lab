/**
 * verify-gc-baseline.mjs — reproducible verification entry point for the
 * GC-FID baseline inspection / preview / correction work.
 *
 * Runs entirely on SYNTHETIC analytic fixtures (no instrument share, no
 * backend, no canonical writes):
 *
 *  1. Registry contract — config/analysis/gc-baseline-methods.yaml declares
 *     all four methods (arPLS, asLS, SNIP, rolling ball), per-method
 *     parameters with defaults/bounds/units, and the pinned analysis
 *     library. Method policy lives in data, not code.
 *  2. Ground-truth fits — the versioned executor module
 *     (computable_lab_analysis.peak_integration_baseline) is exercised on
 *     four declared trace types: flat control, late rising baseline,
 *     resolved peak on the rise, broad unresolved feature. Numerical
 *     tolerances are DERIVED from the fixture's known area, sample spacing
 *     and declared noise — never magic numbers.
 *  3. Failure classes — flat trace, short segment, non-finite input,
 *     all-off masks, unknown method and out-of-bounds parameters each return
 *     a NAMED diagnostic; the current integration is never touched (the fit
 *     simply is not produced).
 *  4. Legacy preservation — the historical engine modules
 *     (peak_integration{,_v2,_v2_1}.py) are byte-identical to HEAD, so the
 *     exact replay of existing recipes is unchanged.
 *  5. Visual evidence — an SVG of original + dashed baseline + corrected
 *     residual around the late rise for every method is written, and
 *     screenshotted with the bundled Chromium when available.
 *  6. A results summary (check counts, numeric results, plotted-point
 *     counts, fit timings) is written next to the artifacts for pi-monitor.
 *
 * Bounded view-only interactions (zero evidence refetch / zero fit jobs on
 * view toggles) are asserted in the app unit suite
 * (src/run/gc/working/GcBaseline.test.tsx) and the working-analyzer suite;
 * this script covers the executor + registry + visual layers end to end.
 *
 * Accepted scope: journey-level behaviour (per-sample/batch apply, undo,
 * frozen-report immutability, mixed-method report labelling) is asserted by
 * the server suites — GcBaselineApply.test.ts drives the real working-
 * operation pipeline end to end, GcFinalization/GcAnalysisReport cover the
 * frozen snapshot and report layers — so this script deliberately runs on
 * synthetic fixtures alone and does not launch a browser journey.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parse: parseYaml } = require("yaml");

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..", "..");
const PYTHON_SRC = resolve(REPO_ROOT, "server/python-executor-service/src");
const REGISTRY_PATH = resolve(REPO_ROOT, "config/analysis/gc-baseline-methods.yaml");
const ARTIFACT_DIR =
  process.env.GC_BASELINE_ARTIFACT_DIR ??
  "/home/brad/opt/qwen4-fleet/state/tasks/b4498c2f-8285-453f-bfac-ebcd75aa24a5/browser-artifacts/coder";
mkdirSync(ARTIFACT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Declared synthetic fixture (analytic truth; every tolerance derives from
// these constants).
// ---------------------------------------------------------------------------
const DT = 0.05; // native sample spacing, minutes
const T0 = 0.0,
  T_END = 40.0;
const BASELINE_0 = 100.0; // pA at t0
const DRIFT = 4.0; // pA/min rising baseline
const DRIFT_SPAN = DRIFT * (T_END - T0); // 160 pA
const PLANTED_RT = 20.0,
  PLANTED_SIGMA = 0.15,
  PLANTED_AREA = 800.0; // pA·min
const BROAD_RT = 30.0,
  BROAD_SIGMA = 2.5,
  BROAD_AREA = 1500.0;
const NOISE = 2.0; // declared deterministic noise amplitude
// Tolerances derived from the fixture declarations:
const DRIFT_TOL = 0.05 * DRIFT_SPAN; // 8 pA median deviation
const AREA_TOL = 0.1 * PLANTED_AREA; // GC-1 pinned 10% area tolerance
const RT_TOL = DT; // one native sample spacing
const BROAD_LO = BROAD_RT - 2.5 * BROAD_SIGMA,
  BROAD_HI = BROAD_RT + 2.5 * BROAD_SIGMA;

let seed = 20240315;
const rand = () => {
  // deterministic LCG — declared fixture noise, reproducible across runs
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const gauss = (t, rt, sigma, area) =>
  (area / (sigma * Math.sqrt(2 * Math.PI))) *
  Math.exp(-0.5 * ((t - rt) / sigma) ** 2);
const trueBaseline = (t) => BASELINE_0 + DRIFT * t;

function trace({ planted = true, broad = true, flat = false } = {}) {
  const n = Math.round((T_END - T0) / DT) + 1;
  const axis = [],
    values = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * DT;
    axis.push(t);
    values.push(
      // Flat control: exactly constant — the declared policy treats a trace
      // with no variation as a named diagnostic, not an estimate.
      flat
        ? BASELINE_0
        : trueBaseline(t) +
          (planted ? gauss(t, PLANTED_RT, PLANTED_SIGMA, PLANTED_AREA) : 0) +
          (broad ? gauss(t, BROAD_RT, BROAD_SIGMA, BROAD_AREA) : 0) +
          (rand() - 0.5) * NOISE,
    );
  }
  return { axis, values };
}

// ---------------------------------------------------------------------------
// Check harness
// ---------------------------------------------------------------------------
const results = {
  startedAt: new Date().toISOString(),
  checks: [],
  fits: {},
  plottedPoints: {},
  screenshots: [],
};
let failures = 0;
function check(name, condition, detail = "") {
  results.checks.push({ name, ok: Boolean(condition), ...(detail ? { detail } : {}) });
  if (!condition) failures++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

function runPython(payload) {
  const out = execFileSync(
    "python3",
    ["-m", "computable_lab_analysis.peak_integration_baseline"],
    {
      input: JSON.stringify(payload),
      env: { ...process.env, PYTHONPATH: PYTHON_SRC },
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return JSON.parse(out.trim());
}
function runPythonExpectingFailure(payload) {
  try {
    const parsed = runPython(payload);
    return parsed; // success:false with a code
  } catch (error) {
    // exit code 1 with JSON on stdout — execFileSync throws; re-read stderr?
    // The module prints JSON to stdout and exits 1; node hides stdout on
    // throw, so re-run capturing stdout explicitly.
    const stdout = error.stdout?.toString() ?? "";
    try {
      return JSON.parse(stdout.trim());
    } catch {
      return { success: false, code: "UNPARSEABLE", error: String(error.message) };
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Registry contract (data-driven methods, parameters, pin)
// ---------------------------------------------------------------------------
const registry = parseYaml(readFileSync(REGISTRY_PATH, "utf8"));
const methods = Object.keys(registry.methods).sort();
check(
  "registry declares all four methods",
  JSON.stringify(methods) === JSON.stringify(["arpls", "asls", "rolling-ball", "snip"]),
  methods.join(","),
);
check(
  "registry pins the analysis library",
  registry.library?.name === "pybaselines" && Boolean(registry.library?.pin),
  `${registry.library?.name}==${registry.library?.pin}`,
);
check(
  "every method declares parameters with defaults and bounds",
  Object.values(registry.methods).every((m) =>
    Object.values(m.params).every(
      (p) => "default" in p && ("minimum" in p || p.kind === "boolean"),
    ),
  ),
);
check(
  "time-based parameters declare native-spacing translation",
  registry.methods["snip"].params.maxHalfWindowMin.pointsFromMinutes === true &&
    registry.methods["rolling-ball"].params.halfWindowMin.pointsFromMinutes === true,
);

// ---------------------------------------------------------------------------
// 2. Ground-truth fits on the four declared trace types
// ---------------------------------------------------------------------------
const methodParams = {
  arpls: {},
  asls: {},
  snip: {},
  "rolling-ball": { halfWindowMin: 1.0 },
};
const eggTrace = trace({ planted: true, broad: true });
const fitSeries = {};
const areaWithin = (values, axis, lo, hi) => {
  let total = 0;
  for (let i = 0; i < axis.length - 1; i++)
    if ((axis[i] >= lo && axis[i] <= hi) || (axis[i + 1] >= lo && axis[i + 1] <= hi))
      total += 0.5 * (values[i] + values[i + 1]) * (axis[i + 1] - axis[i]);
  return total;
};
for (const [method, params] of Object.entries(methodParams)) {
  const started = Date.now();
  const result = runPython({
    axis: eggTrace.axis,
    values: eggTrace.values,
    method,
    params,
    offRegions: [],
  });
  const ms = Date.now() - started;
  check(`fit succeeds: ${method}`, result.success, result.error ?? "");
  if (!result.success) continue;
  const fit = result.fit;
  // Plot series kept beside (never inside) the summary record.
  fitSeries[method] = { baseline: fit.baseline, residual: fit.residual };
  results.fits[method] = { ms, ...fit, baseline: undefined, residual: undefined };
  // Drift attenuation: median deviation from the declared ramp away from
  // features, within 5% of the declared drift span.
  const devs = [];
  for (let i = 0; i < fit.baseline.length; i++) {
    const t = eggTrace.axis[i];
    if (Math.abs(t - PLANTED_RT) > 1.0 && (t < BROAD_LO || t > BROAD_HI))
      devs.push(Math.abs(fit.baseline[i] - trueBaseline(t)));
  }
  devs.sort((a, b) => a - b);
  const medianDev = devs[Math.floor(devs.length / 2)];
  check(
    `drift attenuated: ${method}`,
    medianDev < DRIFT_TOL,
    `median deviation ${medianDev.toFixed(2)} pA < ${DRIFT_TOL.toFixed(1)} pA`,
  );
  // Planted peak: area within the declared 10% tolerance, retention within
  // one native spacing (native times preserved).
  const area = areaWithin(
    fit.residual.map((r) => r), // residual = corrected signal
    eggTrace.axis,
    PLANTED_RT - 5 * PLANTED_SIGMA,
    PLANTED_RT + 5 * PLANTED_SIGMA,
  );
  check(
    `planted-peak area within tolerance: ${method}`,
    Math.abs(area - PLANTED_AREA) < AREA_TOL,
    `${area.toFixed(1)} vs ${PLANTED_AREA} pA·min (±${AREA_TOL})`,
  );
  let best = 0;
  for (let i = 1; i < fit.residual.length; i++)
    if (fit.residual[i] > fit.residual[best]) best = i;
  check(
    `planted-peak retention preserved: ${method}`,
    Math.abs(eggTrace.axis[best] - PLANTED_RT) <= RT_TOL,
    `detected at ${eggTrace.axis[best].toFixed(3)} min`,
  );
  // Broad unresolved feature: removal fraction is REPORTED (sensitivity).
  // No output may imply the feature is any particular compound.
  let featureArea = 0,
    removed = 0;
  for (let i = 0; i < eggTrace.axis.length; i++) {
    const t = eggTrace.axis[i];
    if (t >= BROAD_LO && t <= BROAD_HI) {
      featureArea += gauss(t, BROAD_RT, BROAD_SIGMA, BROAD_AREA) * DT;
      removed += (fit.baseline[i] - trueBaseline(t)) * DT;
    }
  }
  results.fits[method].broadFeatureRemoval = removed / featureArea;
  results.plottedPoints[method] = fit.baseline.length;
  console.log(
    `      ${method}: broad-feature removal ${(100 * removed / featureArea).toFixed(1)}% ` +
      `(reported sensitivity; no identification implied) · ${fit.baseline.length} plotted points · ${ms} ms`,
  );
}
const removals = Object.values(results.fits).map((f) => f.broadFeatureRemoval);
check(
  "method sensitivity on the broad feature is visible (no identification claimed)",
  removals.length === 4 && Math.max(...removals) - Math.min(...removals) > 0.5,
  removals.map((r) => r.toFixed(2)).join(" / "),
);
check(
  "arPLS is conservative on the broad feature (declared ground truth)",
  results.fits.arpls?.broadFeatureRemoval < 0.2,
);

// Flat control: the declared policy is a named diagnostic, not an estimate.
for (const method of Object.keys(methodParams)) {
  const flat = trace({ flat: true });
  const result = runPythonExpectingFailure({
    axis: flat.axis,
    values: flat.values,
    method,
    params: {},
    offRegions: [],
  });
  check(
    `flat control returns a named diagnostic: ${method}`,
    result.success === false && result.code === "FLAT_TRACE",
    result.code ?? "",
  );
}

// ---------------------------------------------------------------------------
// 3. Failure classes — named diagnostics, integration untouched
// ---------------------------------------------------------------------------
const failureCases = [
  { name: "short segment", payload: { axis: [0, 0.1, 0.2], values: [1, 2, 3], method: "arpls", params: {} }, code: "SHORT_SIGNAL" },
  {
    name: "non-finite input",
    payload: (() => {
      const t = trace();
      t.values[100] = Number.NaN;
      return { axis: t.axis, values: t.values.map((v) => (Number.isFinite(v) ? v : 0)), method: "arpls", params: {}, nonFiniteIndex: 100 };
    })(),
    code: "NON_FINITE_INPUT",
    transform: (p) => {
      const values = [...p.values];
      values[p.nonFiniteIndex] = null; // JSON null → Python None → non-finite path
      return { ...p, values };
    },
  },
  {
    name: "all-off masks",
    payload: { ...trace(), method: "arpls", params: {}, offRegions: [{ startMin: 0, endMin: null }] },
    code: "MASK_ALL_OFF",
  },
  { name: "unknown method", payload: { ...trace(), method: "magic", params: {} }, code: "UNKNOWN_METHOD" },
  { name: "out-of-bounds parameter", payload: { ...trace(), method: "arpls", params: { lam: -1 } }, code: "PARAM_OUT_OF_BOUNDS" },
];
for (const failure of failureCases) {
  const payload = failure.transform ? failure.transform(failure.payload) : failure.payload;
  const result = runPythonExpectingFailure(payload);
  check(
    `failure class "${failure.name}" returns ${failure.code}`,
    result.success === false && result.code === failure.code,
    `${result.code ?? "no code"}: ${(result.error ?? "").slice(0, 90)}`,
  );
}

// ---------------------------------------------------------------------------
// 4. Legacy engine preservation (exact replay of existing recipes)
// ---------------------------------------------------------------------------
try {
  execFileSync(
    "git",
    ["diff", "--quiet", "HEAD", "--",
      "server/python-executor-service/src/computable_lab_analysis/peak_integration.py",
      "server/python-executor-service/src/computable_lab_analysis/peak_integration_v2.py",
      "server/python-executor-service/src/computable_lab_analysis/peak_integration_v2_1.py"],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  check("historical engines 1/2/2.1 are byte-identical to HEAD (exact replay preserved)", true);
} catch {
  check("historical engines 1/2/2.1 are byte-identical to HEAD (exact replay preserved)", false, "engines were modified");
}

// ---------------------------------------------------------------------------
// 5. Visual evidence: original + dashed baseline + corrected, all methods
// ---------------------------------------------------------------------------
const W = 980,
  H = 300,
  PAD = { l: 60, r: 16, t: 16, b: 34 };
function svgPanel(method, fit) {
  const { axis } = eggTrace;
  const series = [
    { name: "Original signal", values: eggTrace.values, color: "#2563eb", dash: "" },
    { name: "Fitted baseline (" + method + ")", values: fit.baseline, color: "#d97706", dash: "6 4" },
    { name: "Corrected residual", values: fit.residual, color: "#059669", dash: "" },
  ];
  let low = Infinity,
    high = -Infinity;
  for (const s of series)
    for (const v of s.values) {
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
  const x = (t) => PAD.l + ((t - T0) / (T_END - T0)) * (W - PAD.l - PAD.r);
  const y = (v) => H - PAD.b - ((v - low) / Math.max(high - low, 1e-9)) * (H - PAD.t - PAD.b);
  const path = (values) =>
    values.map((v, i) => `${i ? "L" : "M"}${x(axis[i]).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Baseline inspection, ${method}">
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  <text x="${PAD.l}" y="12" font-size="12" font-family="sans-serif">GC-FID baseline inspection — ${method} · late rise from ~10 min · planted peak 20 min · broad unresolved feature 30 min (no identity implied)</text>
  <line x1="${PAD.l}" y1="${y(0)}" x2="${W - PAD.r}" y2="${y(0)}" stroke="#9ca3af"/>
  <line x1="${x(PLANTED_RT)}" y1="${PAD.t}" x2="${x(PLANTED_RT)}" y2="${H - PAD.b}" stroke="#e5e7eb"/>
  <line x1="${x(BROAD_RT)}" y1="${PAD.t}" x2="${x(BROAD_RT)}" y2="${H - PAD.b}" stroke="#e5e7eb"/>
  ${series.map((s) => `<path d="${path(s.values)}" fill="none" stroke="${s.color}" stroke-width="1.2"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""}/>`).join("")}
  ${series.map((s, i) => `<rect x="${PAD.l + i * 260}" y="${H - 20}" width="10" height="3" fill="${s.color}"/><text x="${PAD.l + 14 + i * 260}" y="${H - 16}" font-size="10" font-family="sans-serif">${s.name}</text>`).join("")}
  <text x="${PAD.l}" y="${H - 4}" font-size="9" font-family="sans-serif">retention time (min) · signal (pA) · dashed = fitted baseline; measured retention times unchanged</text>
</svg>`;
}
const panels = Object.entries(fitSeries).map(([method, fit]) => svgPanel(method, fit));
writeFileSync(resolve(ARTIFACT_DIR, "gc-baseline-panels.svg"), panels.join("\n"));
const html = `<!doctype html><html><head><meta charset="utf-8"><title>GC baseline verification</title>
<style>body{margin:0;background:#fff;font-family:sans-serif}div{page-break-after:always}</style></head>
<body>${panels.map((p) => `<div>${p}</div>`).join("")}</body></html>`;
writeFileSync(resolve(ARTIFACT_DIR, "gc-baseline-panels.html"), html);
check("visual panels written for all four methods", panels.length === 4);

let screenshot = null;
try {
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W + 32, height: 4 * H + 48 } });
  await page.goto("file://" + resolve(ARTIFACT_DIR, "gc-baseline-panels.html"));
  screenshot = resolve(ARTIFACT_DIR, "gc-baseline-panels.png");
  await page.screenshot({ path: screenshot, fullPage: true });
  await browser.close();
  check("screenshot written", true, screenshot);
} catch (error) {
  check("screenshot written", false, `Chromium unavailable: ${String(error).slice(0, 120)} (SVG panels retained)`);
}
results.screenshots = [resolve(ARTIFACT_DIR, "gc-baseline-panels.svg"), ...(screenshot ? [screenshot] : [])];

// ---------------------------------------------------------------------------
// Summary for pi-monitor
// ---------------------------------------------------------------------------
results.finishedAt = new Date().toISOString();
results.totals = {
  checks: results.checks.length,
  passed: results.checks.filter((c) => c.ok).length,
  failed: failures,
};
writeFileSync(resolve(ARTIFACT_DIR, "gc-baseline-verify-summary.json"), JSON.stringify(results, null, 2));
console.log(
  `\n${results.totals.passed}/${results.totals.checks} checks passed · artifacts in ${ARTIFACT_DIR}`,
);
process.exit(failures ? 1 : 0);