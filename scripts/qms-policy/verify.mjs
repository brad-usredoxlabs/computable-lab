/** Run after preview.mts: node scripts/qms-policy/verify.mjs <fixture root>.
 * The matrix clicks the shipped Settings and registry controls. Readiness and
 * authoring checks additionally use the real HTTP API. No transport is mocked.
 * After restarting preview.mts --resume <root>, run this with --restart. */
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
const root=resolve(process.argv[2]??'');
assert.equal(JSON.parse(await readFile(root+'/fixture.json','utf8')).type,'qms-policy-browser');
const s=JSON.parse(await readFile(root+'/sessions.json','utf8'));
assert(![3001,5174,3092,5192,3093,5193].some(p=>[s.ports.backend,s.ports.frontend].includes(p)),'Refusing live lane ports.');
const origin=`http://127.0.0.1:${s.ports.frontend}`;
const api=`http://127.0.0.1:${s.ports.backend}/api`;
async function request(path,body,actor=s.admin,method=body?'POST':'GET') {
 const response=await fetch(api+path,{method,headers:{'content-type':'application/json',...(actor?.token?{'x-cl-session':actor.token}:{})},...(body?{body:JSON.stringify(body)}:{})});
 return {status:response.status,body:await response.json()};
}
const appRequire=createRequire(new URL('../../app/package.json',import.meta.url));
const {chromium}=appRequire('@playwright/test');
const browser=await chromium.launch({...(process.env.QMS_CHROMIUM?{executablePath:process.env.QMS_CHROMIUM}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
async function pageFor(actor) {
 const context=await browser.newContext({viewport:{width:1440,height:1100}});
 await context.addInitScript(({token,userId})=>{localStorage.setItem('cl.sessionToken',token);localStorage.setItem('cl.currentUserId',userId);},actor);
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));return page;
}
const admin=await pageFor(s.admin);
const operator=await pageFor(s.operator);
const reviewer=await pageFor(s.reviewer);
const screenshot=async(page,name)=>page.screenshot({path:root+'/evidence/'+name+'.png',fullPage:true});
async function switchBundle(label,id) {
 await admin.goto(origin+'/settings',{waitUntil:'domcontentloaded'});
 const response=admin.waitForResponse(r=>r.url().endsWith('/api/settings/lab')&&r.request().method()==='PATCH');
 await admin.locator('.policy-bundle-card').filter({has:admin.getByRole('heading',{name:label,exact:true})}).click();
 const changed=await response;assert.equal(changed.status(),200,await changed.text());
 assert.equal((await request('/settings/lab')).body.policyBundleId,id);
 await admin.reload({waitUntil:'domcontentloaded'});
 await admin.locator('.policy-bundle-card[data-active="true"]').filter({hasText:label}).waitFor();
}
async function selectRecord(page,tab,name) {
 await page.goto(origin+'/registry',{waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:tab,exact:true}).click();
 await page.locator('.registry-row').filter({hasText:name}).click();
 await page.getByTestId('document-control-bar').waitFor();
}
try {
 if(process.argv.includes('--restart')) {
  const prior=JSON.parse(await readFile(root+'/evidence/matrix.json','utf8'));
  assert.equal((await request('/settings/lab')).body.policyBundleId,prior.restartExpected);
  await admin.goto(origin+'/settings');
  await admin.locator('.policy-bundle-card[data-active="true"]').filter({hasText:'Tracked'}).waitFor();
  await screenshot(admin,'after-backend-restart');
  await switchBundle('Sandbox','POL-SANDBOX');
  await writeFile(root+'/evidence/restart.json',JSON.stringify({persisted:prior.restartExpected,restored:'POL-SANDBOX',errors},null,2));
  console.log('QMS_RESTART_PASSED');
 } else {
  // Ensure the fixture's named reviewer has editor access through the normal
  // sharing endpoint; document-control roles are a separate declared grant.
  assert.equal((await request('/records/DOC-QMS-SIGN/access-policy',{visibility:'private',grants:[{principalType:'user',principalId:s.reviewer.userId,role:'editor'}]},s.operator,'PUT')).status,200);
  const rows=[];
  for(const [suffix,label,enforced,startStatus] of [
   ['SANDBOX','Sandbox',false,200],['NOTEBOOK','Lab Notebook',false,200],
   ['TRACKED','Tracked',true,409],['REGULATED','Regulated',true,403],
  ]) {
   const id='POL-'+suffix;
   await switchBundle(label,id);
   await screenshot(admin,'settings-'+suffix.toLowerCase());
   const equipmentId='EQP-QMS-'+suffix;
   const equipment=(await request('/records/'+equipmentId,undefined,s.operator)).body.record.payload;
   assert.equal(equipment.readiness.calibrationRequired,true,'Fixture must require calibration.');
   assert.notEqual(equipment.createdBy,s.operator.userId,'Lifecycle refusal requires an actor who is not the assigned author.');
   const edit=await request('/records/'+equipmentId,{payload:{...equipment,name:equipment.name+' reviewed'}},s.operator,'PUT');
   assert.equal(edit.status,enforced?403:200,JSON.stringify(edit.body));
   await selectRecord(operator,'Equipment','QMS '+suffix+' equipment');
   const activated=operator.waitForResponse(r=>r.url().endsWith('/api/records/'+equipmentId)&&r.request().method()==='PUT');
   await operator.getByTestId('document-control-bar').getByRole('button',{name:'Activate',exact:true}).click();
   const activation=await activated;assert.equal(activation.status(),enforced?422:200,await activation.text());
   if(enforced) await operator.getByTestId('transition-error').waitFor();
   else await operator.locator('.dcb__state-pill').filter({hasText:/^active$/}).waitFor();
   await screenshot(operator,'lifecycle-'+suffix.toLowerCase());
   const current=(await request('/records/'+equipmentId,undefined,s.operator)).body.record.payload;
   assert.equal(current.state,enforced?'draft':'active');
   const start=await request('/runs/RUN-QMS-'+suffix+'/start',{},s.operator);
   assert.equal(start.status,startStatus,JSON.stringify(start.body));
   if(suffix==='TRACKED') {
    const acknowledgements=start.body.details.confirmationRequired;
    assert(acknowledgements.includes('CAL_NEVER'));
    assert.equal((await request('/runs/RUN-QMS-'+suffix+'/start',{acknowledgements},s.operator)).status,200);
   }
   rows.push({bundle:id,settingsClickAndReload:true,authoringHttp:edit.status,lifecycleUi:activation.status(),readinessHttp:start.status});
  }
  await operator.goto(origin+'/settings');
  const refused=operator.waitForResponse(r=>r.url().endsWith('/api/settings/lab')&&r.request().method()==='PATCH');
  await operator.locator('.policy-bundle-card').filter({hasText:'Sandbox'}).click();
  assert.equal((await refused).status(),403);
  await operator.getByTestId('lab-settings-error').waitFor();
  assert.equal(await operator.locator('.policy-bundle-card').count(),4);
  assert.equal((await request('/settings/lab')).body.policyBundleId,'POL-REGULATED');
  await screenshot(operator,'non-admin-refusal');
  const unknown=await request('/settings/lab',{policyBundleId:'POL-NOT-A-BUNDLE'},s.admin,'PATCH');
  assert.equal(unknown.status,400);assert.match(unknown.body.message,/POL-NOT-A-BUNDLE/);
  for(const route of ['/settings/lab','/config']) for(const headers of [{},{'x-cl-session':'invalid'},{'x-cl-session':'invalid','x-user-id':'USR-LOCAL-ADMIN'}]) {
   const payload=route==='/config'?{lab:{policyBundleId:'POL-SANDBOX'}}:{policyBundleId:'POL-SANDBOX'};
   assert.equal((await fetch(api+route,{method:'PATCH',headers:{'content-type':'application/json',...headers},body:JSON.stringify(payload)})).status,403);
  }
  assert.equal((await request('/settings/lab')).body.policyBundleId,'POL-REGULATED');
  await selectRecord(reviewer,'Documents','QMS SIGN fixture');
  await reviewer.getByTestId('document-control-bar').getByRole('button',{name:'Approve',exact:true}).click();
  const dialog=reviewer.getByRole('dialog',{name:'Sign transition'});
  await dialog.getByLabel('Password',{exact:true}).fill('incorrect-test-password');
  await dialog.getByRole('button',{name:'Sign',exact:true}).click();
  await reviewer.getByTestId('signature-modal-error').filter({hasText:'Password rejected'}).waitFor();
  assert.equal((await request('/records/DOC-QMS-SIGN',undefined,s.reviewer)).body.record.payload.state,'in_review');
  await screenshot(reviewer,'wrong-password');
  await dialog.getByLabel('Password',{exact:true}).fill(s.password);
  const approved=reviewer.waitForResponse(r=>r.url().endsWith('/api/records/DOC-QMS-SIGN')&&r.request().method()==='PUT');
  await dialog.getByRole('button',{name:'Sign',exact:true}).click();
  const approval=await approved;assert.equal(approval.status(),200,await approval.text());
  await reviewer.locator('.dcb__state-pill--approved').waitFor();
  await reviewer.locator('.taptab-field-row').filter({has:reviewer.locator('.taptab-field-label').filter({hasText:/^State$/})}).filter({hasText:'approved'}).waitFor();
  await screenshot(reviewer,'signed-approval');
  await reviewer.reload();
  await reviewer.getByRole('button',{name:'Documents',exact:true}).click();
  await reviewer.locator('.registry-row').filter({hasText:'QMS SIGN fixture'}).click();
  await reviewer.locator('.dcb__state-pill--approved').waitFor();
  await switchBundle('Sandbox','POL-SANDBOX');
  await screenshot(admin,'sandbox-restored');
  await selectRecord(operator,'Documents','QMS AUTHOR fixture');
  const submitted=operator.waitForResponse(r=>r.url().endsWith('/api/records/DOC-QMS-AUTHOR')&&r.request().method()==='PUT');
  await operator.getByTestId('document-control-bar').getByRole('button',{name:'Submit for review',exact:true}).click();
  assert.equal((await submitted).status(),200);
  await operator.locator('.dcb__state-pill--in_review').waitFor();
  await operator.getByTestId('document-control-bar').getByRole('button',{name:'Approve',exact:true}).click();
  const authorDialog=operator.getByRole('dialog',{name:'Sign transition'});
  await authorDialog.getByLabel('Password',{exact:true}).fill(s.password);
  const selfApproval=operator.waitForResponse(r=>r.url().endsWith('/api/records/DOC-QMS-AUTHOR')&&r.request().method()==='PUT');
  await authorDialog.getByRole('button',{name:'Sign',exact:true}).click();
  assert.equal((await selfApproval).status(),422);
  await operator.getByTestId('transition-error').filter({hasText:'different person'}).waitFor();
  assert.equal((await request('/records/DOC-QMS-AUTHOR',undefined,s.operator)).body.record.payload.state,'in_review');
  await screenshot(operator,'self-approval-refused-in-sandbox');
  // Leave this disposable fixture Tracked to make the restart proof meaningful.
  await switchBundle('Tracked','POL-TRACKED');
  const audits=(await request('/records?kind=audit-event&limit=1000')).body.records;
  assert(audits.some(e=>e.payload.action==='policy_bundle_changed'));
  assert(audits.some(e=>e.payload.action==='lifecycle_transition'));
  assert.deepEqual(errors,[]);
  const receipt={rows,nonAdminUiRefusal:true,unknownIdStatus:unknown.status,credentiallessAndInvalidSessionRefused:true,
   wrongPasswordRefused:true,signedApprovalSurvivesReload:true,selfApprovalRefusedInSandbox:true,roundTripRestoredSandbox:true,restartExpected:'POL-TRACKED',errors};
  await writeFile(root+'/evidence/matrix.json',JSON.stringify(receipt,null,2));
  console.log(JSON.stringify(receipt));
 }
} catch(error) {
 await screenshot(admin,'failure-settings');await screenshot(operator,'failure-operator');await screenshot(reviewer,'failure-reviewer');
 throw error;
} finally {await browser.close();}
