/** Real transport Playwright regression. Seed with preview.mts; never point
 * this at a user’s lane. Screenshots and structured receipts stay in the
 * throwaway fixture. PLATE_MEANING_CHROMIUM optionally selects a local browser.
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const appRequire = createRequire(new URL('../../app/package.json', import.meta.url));
const { chromium } = appRequire('@playwright/test');
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
if (!process.argv[2]) throw new Error('Usage: node scripts/plate-meaning/verify.mjs <fixture root> [--replay]');
const root = resolve(process.argv[2]);
if (JSON.parse(await readFile(root + '/fixture.json', 'utf8')).type !== 'plate-meaning-browser') throw new Error('Not a harness-owned fixture.');
const session = JSON.parse(await readFile(root + '/session.json', 'utf8'));
if ([3001,5174,3092,5192,3093,5193].some(port => [session.ports.backend, session.ports.frontend].includes(port))) throw new Error('Refusing lane ports.');
if (process.argv.includes('--replay')) {
  const prior = JSON.parse(await readFile(root + '/evidence/browser-receipt.json', 'utf8'));
  const base = `http://127.0.0.1:${session.ports.backend}/api`;
  const headers = { 'x-cl-session': session.token, 'content-type': 'application/json' };
  const replay = await fetch(base + '/semantics/well-role-assignments', { method: 'POST', headers, body: JSON.stringify(prior.rosRequest) });
  const result = await replay.json();
  assert.equal(replay.status, 201, JSON.stringify(result)); assert.equal(result.assignmentId, prior.rosAssignment);
  const changed = await fetch(base + '/semantics/well-role-assignments', { method: 'POST', headers, body: JSON.stringify({ ...prior.rosRequest, expectedBehavior: 'decrease' }) });
  assert.equal(changed.status, 409);
  const list = await (await fetch(base + '/records?kind=well-role-assignment&limit=100', { headers })).json();
  assert.equal(list.records.length, 2);
  const proof = { replayedAssignment: result.assignmentId, changedReplayStatus: changed.status, designationCount: list.records.length };
  await writeFile(root + '/evidence/restart-receipt.json', JSON.stringify(proof, null, 2));
  console.log(JSON.stringify(proof)); process.exit(0);
}
const browser = await chromium.launch({ ...(process.env.PLATE_MEANING_CHROMIUM ? { executablePath: process.env.PLATE_MEANING_CHROMIUM } : {}), headless: true, args: ['--no-sandbox','--disable-dev-shm-usage'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.addInitScript(({token,userId}) => { localStorage.setItem('cl.sessionToken', token); localStorage.setItem('cl.currentUserId', userId); }, session);
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(`http://127.0.0.1:${session.ports.frontend}/runs/RUN-KNOWLEDGE`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.getByText('Knowledge verification plate', { exact: true }).waitFor({ timeout: 60000 });
const headers = { 'x-cl-session': session.token };
async function records() {
  const response = await fetch(`http://127.0.0.1:${session.ports.backend}/api/records?limit=1000`, { headers });
  assert.equal(response.status,200);
  const body = await response.json();
  return body.records.filter(r => /(?:well-role-assignment|well-group|assertion|evidence)\.schema\.yaml$/.test(r.schemaId) || r.schemaId === 'computable-lab/context');
}
const before = await records();
assert.equal(before.filter(r => r.schemaId.endsWith('/well-role-assignment.schema.yaml')).length, 0,
  'Start a fresh preview fixture for the browser flow, or use --replay after restarting an existing fixture.');
await page.locator('.tile').filter({ hasText: 'Knowledge verification plate' }).click();
await page.getByText('Group meaning and readout', { exact: true }).waitFor({timeout:10000}).catch(async error => { await page.screenshot({path:root+'/evidence/focus-failure.png',fullPage:true}); console.log((await page.locator('body').innerText()).slice(-4000)); throw error; });
await page.getByText('Group meaning and readout', { exact: true }).click();
// The panel's accessible name is on its container; use the exact aria label
// rather than relying on a browser's implicit role for a plain div.
const meaning = page.locator('[aria-label="Recorded plate meaning"]');
await meaning.getByLabel('Readout focus').waitFor();
assert.deepEqual((await records()).map(r=>r.recordId).sort(), before.map(r=>r.recordId).sort());
const rosKey = 'MCTX-KNOWLEDGE-ROS::RDEF-PLATE-FAR_RED-ROS';
const morphKey = 'MCTX-KNOWLEDGE-MORPH::RDEF-MORPH-TRITC';
await meaning.getByLabel('Readout focus').selectOption(rosKey);
await meaning.getByRole('button',{name:'Record meaning',exact:true}).click();
await meaning.getByLabel('Intended role',{exact:true}).selectOption('positive_control');
await meaning.getByLabel('Expected response',{exact:true}).selectOption('increase');
await meaning.getByLabel('Why this role?',{exact:true}).fill('Checks the ROS response in this experimental condition.');
const rosResponse = page.waitForResponse(r=>r.url().endsWith('/api/semantics/well-role-assignments') && r.request().method()==='POST');
await meaning.getByRole('button',{name:'Save meaning',exact:true}).click();
const rosSaved = await rosResponse; assert.equal(rosSaved.status(),201,await rosSaved.text());
const rosReceipt = await rosSaved.json();
await meaning.locator('p').filter({hasText:'Checks the ROS response in this experimental condition.'}).waitFor();
await page.screenshot({path:root+'/evidence/ros-saved.png',fullPage:true});
await meaning.getByLabel('Readout focus').selectOption(morphKey);
await meaning.getByText('No role assigned for this readout.',{exact:true}).waitFor();
assert.match(await meaning.innerText(),/Treatment group: A1, A2, A3/);
await page.screenshot({path:root+'/evidence/morphology-unassigned.png',fullPage:true});
await meaning.getByRole('button',{name:'Record meaning',exact:true}).click();
await meaning.getByLabel('Intended role',{exact:true}).selectOption('sample');
await meaning.getByLabel('Why this role?',{exact:true}).fill('Experimental condition for mitochondrial morphology; no control role is claimed.');
const morphResponse = page.waitForResponse(r=>r.url().endsWith('/api/semantics/well-role-assignments') && r.request().method()==='POST');
await meaning.getByRole('button',{name:'Save meaning',exact:true}).click();
const morphSaved = await morphResponse; assert.equal(morphSaved.status(),201,await morphSaved.text());
const morphReceipt = await morphSaved.json();
await meaning.locator('p').filter({hasText:'Experimental condition for mitochondrial morphology; no control role is claimed.'}).waitFor();
await page.reload({waitUntil:'domcontentloaded'});
await page.waitForLoadState('networkidle');
await page.locator('.tile').filter({ hasText: 'Knowledge verification plate' }).click();
await page.getByText('Group meaning and readout',{exact:true}).click();
await meaning.getByRole('button',{name:'Reload recorded meaning',exact:true}).waitFor();
await meaning.getByLabel('Readout focus').selectOption(rosKey);
await meaning.locator('p').filter({hasText:'Checks the ROS response in this experimental condition.'}).waitFor();
await meaning.getByLabel('Readout focus').selectOption(morphKey);
await meaning.locator('p').filter({hasText:'Experimental condition for mitochondrial morphology; no control role is claimed.'}).waitFor();
await page.screenshot({path:root+'/evidence/morphology-after-reload.png',fullPage:true});
const after = await records();
assert.equal(after.filter(r=>r.schemaId.endsWith('/well-group.schema.yaml')).length,1);
assert.equal(after.filter(r=>r.schemaId.endsWith('/well-role-assignment.schema.yaml')).length,2);
assert.equal(after.filter(r=>r.schemaId.endsWith('/evidence.schema.yaml')).length,0);
for(const r of after.filter(r=>r.schemaId.endsWith('/assertion.schema.yaml'))) assert.equal(r.payload.outcome,undefined);
assert.deepEqual(errors, [], 'The browser flow must not produce uncaught page errors.');
const receipt = {url:page.url(),rosAssignment:rosReceipt.assignmentId,morphologyAssignment:morphReceipt.assignmentId,
  sameGroup:rosReceipt.wellGroupRef.id===morphReceipt.wellGroupRef.id,groupId:rosReceipt.wellGroupRef.id,rosRequest:rosSaved.request().postDataJSON(),
  noExperimentalWritesOnOpen:true,noEvidenceInvented:true,coldPageReload:true,errors};
await writeFile(root+'/evidence/browser-receipt.json',JSON.stringify(receipt,null,2));
console.log(JSON.stringify({ ...receipt, rosRequest: undefined }));
await browser.close();
