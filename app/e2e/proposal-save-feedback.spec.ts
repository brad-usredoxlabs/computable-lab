import {expect,test} from '@playwright/test'
const html=`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><style>body{margin:0;font-family:sans-serif}*{box-sizing:border-box}</style><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/@vite/client"></script></head><body><div id="root"></div><script type="module" src="/e2e/fixtures/proposal-save-feedback.tsx"></script></body></html>`
for(const width of [1440,390,320])for(const dropResponse of [false,true])test(`slow deterministic acceptance ${dropResponse?'recovers a dropped response':'submits once'} with visible feedback at ${width}px`,async({page},info)=>{
 const compiled={draftId:'DRAFT-feedback',revision:1,reviewHash:'a'.repeat(64),canAccept:true,diagnostics:[],result:{sessionDocument:null,summary:'Save 5 GC samples.',recordFields:[{label:'Collection',value:'Butters'},{label:'Samples',value:Array.from({length:5},(_,i)=>'Sample '+(i+1)+' · awaiting integration').join('\n')}]}}
 let attempts=0,accepted=false,release!:()=>void,drop=dropResponse;const requests:string[]=[],errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width,height:900})
 await page.route('**/__proposal-save-feedback',r=>r.fulfill({contentType:'text/html',body:html}))
 await page.route(url=>url.pathname.startsWith('/api/'),async r=>{
  const path=new URL(r.request().url()).pathname;if(r.request().method()!=='GET')requests.push(path)
  if(path.endsWith('/surfaces'))return r.fulfill({json:{surfaces:[]}})
  if(path.endsWith('/drafts/compile'))return r.fulfill({json:compiled})
  if(path.endsWith('/drafts/accept')){attempts++;expect(r.request().postDataJSON()).toEqual({draftId:compiled.draftId,revision:1,reviewHash:compiled.reviewHash});await new Promise<void>(resolve=>{release=resolve});accepted=true;if(drop){drop=false;return r.abort('connectionfailed')}return r.fulfill({json:compiled.result})}
  if(path.endsWith('/drafts/DRAFT-feedback'))return r.fulfill({json:{input:{adapter:'gc-review'},status:accepted?'accepted':'review',compiled,accepted:compiled.result}})
  return r.fulfill({status:404,json:{error:'Unexpected request '+path}})
 })
 await page.goto('/__proposal-save-feedback');await page.getByRole('button',{name:'Review collection',exact:true}).click();await page.getByRole('button',{name:'Accept',exact:true}).click();await expect(page.getByTestId('workstate-card-saving')).toBeVisible();await expect(page.getByRole('region',{name:'Workstate proposal'})).toHaveAttribute('aria-busy','true');await expect(page.getByRole('button',{name:'Accept',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Reject',exact:true})).toHaveCount(0);await expect.poll(()=>attempts).toBe(1)
 await page.screenshot({path:info.outputPath('saving-'+width+'.png')});release()
 if(dropResponse){await expect(page.getByRole('button',{name:'Retry save',exact:true})).toBeVisible();await page.getByRole('button',{name:'Retry save',exact:true}).click();await expect(page.getByTestId('workstate-card-saving')).toBeVisible();await expect.poll(()=>attempts).toBe(2);release()}
 await expect(page.getByTestId('workstate-card-applied')).toBeVisible();await expect(page.getByTestId('receipt')).toHaveText('Saved collection Butters with 5 samples.');const savedAttempts=attempts
 await page.reload();await page.getByRole('button',{name:'Restore saved proposal',exact:true}).click();await expect(page.getByTestId('workstate-card-applied')).toBeVisible();expect(attempts).toBe(savedAttempts)
 expect(requests.every(path=>['/api/drafts/compile','/api/drafts/accept'].includes(path))).toBe(true);expect(errors).toEqual([]);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
