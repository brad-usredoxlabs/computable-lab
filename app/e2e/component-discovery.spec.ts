import {expect,test} from '@playwright/test';

test('component discovery grounds a live chat answer without starting a native interaction',async({browser,request,baseURL})=>{
 test.setTimeout(180000);
 const suffix=Date.now().toString(36).toUpperCase(),actor='USR-CC05A-'+suffix,runId='RUN-cc05a-'+suffix,headers={'x-user-id':actor};
 const context=await browser.newContext({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 let created=false,runCreated=false;
 const idsBefore=async()=>{const response=await request.get('/api/records',{headers});expect(response.ok(),await response.text()).toBe(true);return (await response.json()).records.map((r:any)=>r.recordId).sort();};
 try{
  const declared=await request.get('/api/agent/components');expect(declared.ok(),await declared.text()).toBe(true);
  const catalogue=await declared.json();expect(catalogue.components.filter((c:any)=>c.availability.installed).map((c:any)=>c.id)).toEqual(['formulation-preparation','labware-creation','local-equipment-creation','local-record-creation','material-acquisition','protocol-workbench']);
  expect(catalogue.composition).toMatchObject({implemented:true,owner:'CC-05b',maxSteps:8});
  expect((await request.get('/api/agent/components/qpcr-analysis')).status()).toBe(404);
  const create=async(schema:string,payload:Record<string,unknown>,as=headers)=>{const r=await request.post('/api/records',{headers:as,data:{schemaId:`https://computable-lab.com/schema/computable-lab/${schema}.schema.yaml`,payload}});expect(r.ok(),await r.text()).toBe(true);};
  await create('user',{kind:'user',recordId:actor,username:'cc05a-'+suffix.toLowerCase(),displayName:'BROWSER TEST CC05a',email:'cc05a-'+suffix.toLowerCase()+'@example.test',status:'active'},{'x-user-id':'USR-BRAD'});created=true;
  await create('run',{kind:'run',recordId:runId,title:'BROWSER TEST component discovery '+suffix,status:'planned',createdBy:actor});runCreated=true;
  const before=await idsBefore();
  await context.addInitScript(id=>{localStorage.setItem('cl.currentUserId',id);localStorage.setItem('ai-panel-open','true');},actor);
  const page=await context.newPage();
  let scientificWrites=0,nativeStarts=0;
  page.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method())&&/\/api\/records(?:\/|$)/.test(r.url()))scientificWrites++;if(r.url().includes('/api/agent/interactions/start'))nativeStarts++;});
  await page.goto('/runs/'+runId);
  await expect(page.getByTestId('harness-chat-pane')).toBeAttached();
  const input=page.getByRole('textbox',{name:'Message',exact:true});await expect(input).toBeEnabled({timeout:45000});
  const terminal=page.waitForResponse(r=>r.url().includes('/api/ai/')&&r.url().includes('/stream')&&r.request().method()==='POST',{timeout:120000});
  await input.fill('Please answer a question about the injected Conversation Controller component catalogue. Which components are installed? Is qPCR analysis registered, and can you compose an arbitrary journey yet? Give their actual availability. Do not propose events or start any work.');
  await page.getByRole('button',{name:'Send',exact:true}).click();
  const response=await terminal;expect(response.ok(),await response.text()).toBe(true);
  const body=await response.text();await test.info().attach('live-chat-stream',{body,contentType:'text/plain'});
  const frames=body.split('\n').filter(line=>line.startsWith('data: ')).map(line=>JSON.parse(line.slice(6)));
  const answer=frames.filter(frame=>frame.type==='text_delta').map(frame=>frame.delta).join('');
  expect(answer).toMatch(/material.acquisition|material acquisition/i);expect(answer).toMatch(/labware.creation|labware.*creation/i);
  expect(answer).toMatch(/qPCR/i);expect(answer).toMatch(/not (?:yet |currently )?(?:registered|installed|implemented|available|supported)|unregistered|unavailable/i);
  expect(frames.find(frame=>frame.type==='done')?.result.success).toBe(true);
  await expect(input).toBeEnabled({timeout:120000});
  const transcript=await page.getByTestId('harness-chat-pane').innerText();
  expect(transcript).toMatch(/material/i);expect(transcript).toMatch(/labware/i);expect(transcript).toMatch(/qPCR/i);
  expect(transcript).toMatch(/not (?:yet |currently )?(?:registered|installed|implemented|available|supported)|unregistered|unavailable|CC-05b/i);
  expect(scientificWrites).toBe(0);expect(nativeStarts).toBe(0);expect(await idsBefore()).toEqual(before);
  await page.screenshot({path:test.info().outputPath('component-discovery-phone.png')});
  await test.info().attach('catalogue-and-answer',{body:JSON.stringify({actor,runId,catalogue,answer,transcript,scientificWrites,nativeStarts},null,2),contentType:'application/json'});
 }finally{
  await context.close();
  if(runCreated){const r=await request.delete('/api/records/'+runId,{headers});expect(r.ok(),await r.text()).toBe(true);}
  if(created){const r=await request.delete('/api/records/'+actor,{headers:{'x-user-id':'USR-BRAD'}});expect(r.ok(),await r.text()).toBe(true);}
 }
});
