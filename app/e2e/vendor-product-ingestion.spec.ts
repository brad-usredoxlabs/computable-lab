import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { createEditorProjectionService } from '../../server/src/ui/EditorProjectionService'
import { productIntakePolicy } from '../../server/src/vendor-products/policy'

const policy = productIntakePolicy()
const schema = parse(readFileSync(new URL('../../schema/lab/vendor-product.schema.yaml',import.meta.url),'utf8'))
const uiSpec = parse(readFileSync(new URL('../../schema/lab/vendor-product.ui.yaml',import.meta.url),'utf8'))
const productId='VPR-INTAKE-BROWSER', materialId='MAT-INTAKE-BROWSER', stamp='2026-11-19T12:00:00Z'
const values=[['material_name','Clofibrate'],['product_name','Clofibrate'],['vendor','Browser fixture supplier'],['catalog_number','CAT-123'],['cas_number','637-07-0'],['molecular_weight',242.7]]
const facts=values.map(([field,value],index)=>({id:`fact-${index}`,field,value,...(field==='molecular_weight'?{unit:'g/mol'}:{}),evidence:{sourceId:'VPDF-PRODUCT',page:1,quote:`Source value: ${value}`}}))
const sources=[{id:'VPDF-PRODUCT',title:'Product datasheet',documentKind:'product_sheet',mediaType:'application/pdf',sha256:'a'.repeat(64),pages:[{pageNumber:1,text:'Clofibrate. CAS 637-07-0. Molecular weight 242.7 g/mol.'}]},{id:'VPDF-SDS',title:'Safety data sheet',documentKind:'safety_data_sheet',mediaType:'application/pdf',sha256:'b'.repeat(64),pages:[{pageNumber:1,text:'Safety data sheet for the browser fixture.'}]}]
const product={recordId:productId,schemaId:schema.$id,payload:{kind:'vendor-product',id:productId,name:'Clofibrate',vendor:'Browser fixture supplier',catalog_number:'CAT-123',field_evidence:[{field:'chemical_properties.cas_number',source_ref:{kind:'record',id:'VPDF-PRODUCT',type:'vendor-pdf'},extraction_ref:{kind:'record',id:'XDR-browser',type:'extraction-draft'},page:1,quote:'CAS 637-07-0.',source_value:'637-07-0',recorded_value:'637-07-0',relationship:'supports'}],material_ref:{kind:'record',type:'material',id:materialId},product_url:'https://vendor.example/clofibrate',molecular_weight:{value:242.7,unit:'g/mol'},chemical_properties:{cas_number:'637-07-0'},documents:sources.map(source=>({id:source.id,title:source.title,document_kind:source.documentKind,source_ref:{kind:'record',id:source.id,type:'vendor-pdf'},download_url:`/api/vendor-product-intake/sources/${source.id}/content`,file_ref:{file_name:`${source.documentKind}.pdf`,media_type:'application/pdf'},provenance:{source_type:'url',added_at:stamp}}))},meta:{contentSha:'product-r1'}}
const projection=createEditorProjectionService().project(uiSpec,product.payload,schema.$id,productId)

test('selecting a vendor product completes the material journey without another start or save decision',async({page})=>{
 const checkpoint={checkpointId:'cp-auto-vendor',endpoint:'event-editor',scope:'RUN-auto-intake',threadId:'original-thread'}
 let extractions=0,accepts=0
 await page.addInitScript(()=>localStorage.setItem('cl.currentUserId','USR-BRAD'))
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/api/config')return route.fulfill({json:{integrations:{exa:{enabled:true}}}})
  if(path==='/api/materials/search'||path==='/api/materials/formulations/summary')return route.fulfill({json:{items:[]}})
  if(path==='/api/resolve')return route.fulfill({json:{candidates:[]}})
  if(path==='/api/vendor/exa/search')return route.fulfill({json:{configured:true,items:[{id:'selected-vendor',title:'Selected Clofibrate vendor',url:'https://vendor.example/clofibrate',category:'catalog',source:'exa'}]}})
  if(path==='/api/vendor-product-intake/policy')return route.fulfill({json:policy})
  if(path==='/api/vendor-product-intake'){extractions++;return route.fulfill({json:{extractionId:'XDR-auto',policy,candidate:{facts,warnings:[]},sources,warnings:[],compiled:{draftId:'DRAFT-auto',revision:1,reviewHash:'authorized-selection',canAccept:true,diagnostics:[],result:{materialId,productId,label:'Clofibrate'}}}})}
  if(path==='/api/drafts/accept'){accepts++;expect(route.request().postDataJSON().reviewHash).toBe('authorized-selection');return route.fulfill({json:{materialId,productId,label:'Clofibrate'}})}
  if(path==='/api/records/'+productId)return route.fulfill({json:{record:product}})
  if(path==='/api/records/'+materialId)return route.fulfill({json:{record:{recordId:materialId,payload:{kind:'material',name:'Clofibrate'},meta:{contentSha:'material-r1'}}}})
  if(route.request().method()!=='GET')return route.fulfill({json:{}})
  return route.continue()
 })
 const query=new URLSearchParams({prefillName:'clofibrate',pendingCheckpoint:JSON.stringify(checkpoint),returnTo:'/runs/RUN-auto-intake',clarificationRequest:'material-clofibrate'})
 await page.goto(`/ingestion/materials?${query}`)
 await page.getByRole('button').filter({hasText:'Selected Clofibrate vendor'}).click()
 await page.waitForURL(url=>url.pathname==='/runs/RUN-auto-intake'&&url.searchParams.has('materialReturn'))
 const returned=JSON.parse(new URL(page.url()).searchParams.get('materialReturn')!)
 expect(returned).toMatchObject({checkpoint,productId,materialId,materialRevision:'material-r1',productRevision:'product-r1'})
 expect(extractions).toBe(1);expect(accepts).toBe(1)
})

for(const viewport of [{width:390,height:844},{width:320,height:568}]){
 test(`vendor source review, ontology links and stored SDS at ${viewport.width}px`,async({browser,baseURL})=>{
  const context=await browser.newContext({baseURL,viewport,isMobile:true,hasTouch:true,acceptDownloads:true})
  const page=await context.newPage();let accepted=false,oldCreates=0,extractions=0,compiledBody:any
  await page.addInitScript(()=>localStorage.setItem('cl.currentUserId','USR-BRAD'))
  await page.route('**/api/**',async route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/config')return route.fulfill({json:{integrations:{exa:{enabled:true}}}})
   if(path==='/api/materials/search'||path==='/api/materials/formulations/summary')return route.fulfill({json:{items:[]}})
   if(path==='/api/resolve')return route.fulfill({json:{candidates:[]}})
   if(path==='/api/vendor/exa/search')return route.fulfill({json:{configured:true,items:[{id:'vendor-hit',title:'Vendor fixture Clofibrate',url:'https://vendor.example/clofibrate',category:'catalog',source:'exa'}]}})
   if(path==='/api/vendor/exa/from'){oldCreates++;return route.fulfill({status:400,json:{error:'Premature materialization'}})}
   if(path==='/api/vendor-product-intake/policy')return route.fulfill({json:policy})
   if(path==='/api/vendor-product-intake'){extractions++;return route.fulfill({json:{extractionId:'XDR-browser',policy,candidate:{facts,warnings:[]},sources,warnings:[],compiled:{draftId:'DRAFT-browser',revision:1,reviewHash:'initial-review',canAccept:true,diagnostics:[],result:{materialId,productId,label:'Clofibrate'}}}})}
   if(path==='/api/ontology/search')return route.fulfill({json:{results:[{id:'NCBITaxon:9606',label:'Homo sapiens',namespace:'ncbitaxon',uri:'http://purl.obolibrary.org/obo/NCBITaxon_9606'}]}})
   if(path==='/api/drafts/compile'){compiledBody=route.request().postDataJSON();return route.fulfill({json:{draftId:'DRAFT-browser',revision:1,reviewHash:'browser-review',canAccept:true,diagnostics:[],result:{materialId,productId,label:'Clofibrate'}}})}
   if(path==='/api/drafts/accept'){accepted=true;return route.fulfill({json:{materialId,productId,label:'Clofibrate'}})}
   if(path==='/api/records/'+productId)return route.fulfill({json:{record:product}})
   if(path==='/api/ui/record/'+productId)return route.fulfill({json:{record:product,uiSpec,schema}})
   if(path==='/api/ui/record/'+productId+'/editor')return route.fulfill({json:projection})
   if(path.includes('/ui/editor/')||path.includes('/editor-projection'))return route.fulfill({json:projection})
   if(path.startsWith('/api/schemas/'))return route.fulfill({json:{schemaId:schema.$id,schema}})
   if(path==='/api/ui/spec'||path.startsWith('/api/ui/spec/'))return route.fulfill({json:uiSpec})
   if(path==='/api/vendor-product-intake/sources/VPDF-PRODUCT/content')return route.fulfill({body:Buffer.from('%PDF-1.4\nStored product fixture.'),contentType:'application/pdf',headers:{'content-disposition':'attachment; filename="product-sheet.pdf"'}})
   if(path==='/api/vendor-product-intake/sources/VPDF-SDS/content')return route.fulfill({body:Buffer.from('%PDF-1.4\nStored SDS fixture.'),contentType:'application/pdf',headers:{'content-disposition':'attachment; filename="safety_data_sheet.pdf"'}})
   if(route.request().method()!=='GET')return route.fulfill({json:{}})
   return route.continue()
  })
  await page.goto('/ingestion/materials?prefillName=clofibrate')
  await page.getByRole('button').filter({hasText:'Vendor fixture Clofibrate'}).tap()
  await expect(page.getByRole('heading',{name:'Ingest vendor product',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Download and extract',exact:true})).toHaveCount(0)
  await expect(page.getByRole('textbox',{name:'CAS number',exact:true})).toHaveValue('637-07-0')
  expect(accepted).toBe(false);expect(oldCreates).toBe(0)
  await expect(page.getByTestId('harness-chat-pane')).toBeAttached()
  await page.getByRole('combobox',{name:'Ontology role',exact:true}).selectOption('species')
  await page.getByRole('textbox',{name:'Search Species ontology',exact:true}).fill('human')
  await page.getByRole('button',{name:/Homo sapiens/}).tap()
  await page.getByRole('textbox',{name:'Catalog number',exact:true}).fill('CAT-123-REVIEWED')
  const review=page.getByRole('button',{name:'Review mapped fields',exact:true})
  await expect(review).toBeInViewport({ratio:1});await review.tap()
  await expect(page.getByRole('button',{name:'Save product and return',exact:true})).toBeEnabled()
  expect(compiledBody.intent.ontologyLinks[0].role).toBe('species')
  expect(compiledBody.intent.mappings.some((row:any)=>row.field==='catalog_number'&&row.value==='CAT-123-REVIEWED')).toBe(true)
  expect(extractions).toBe(1);expect(oldCreates).toBe(0)
  const summary=page.locator('summary').filter({hasText:'Safety data sheet'});await summary.tap()
  const download=page.waitForEvent('download');await page.getByRole('link',{name:'Download Safety data sheet',exact:true}).tap();expect((await download).suggestedFilename()).toBe('safety_data_sheet.pdf')
  const save=page.getByRole('button',{name:'Save product and return',exact:true});await expect(save).toBeInViewport({ratio:1});await save.tap()
  await page.waitForURL(`**/record/${productId}`);expect(accepted).toBe(true)
  await expect(page.getByRole('link',{name:'Download safety data sheet',exact:true})).toBeVisible()
  await page.locator('summary').filter({hasText:'Source evidence for'}).click()
  await page.locator('summary').filter({hasText:'chemical_properties.cas_number:'}).click()
  await expect(page.getByText('Supported by source',{exact:true})).toBeVisible()
  const evidenceDownload=page.waitForEvent('download')
  await page.getByRole('link',{name:'Download source for chemical_properties.cas_number',exact:true}).click()
  expect((await evidenceDownload).suggestedFilename()).toBe('product-sheet.pdf')
  await expect(page.getByTestId('harness-chat-pane')).toBeAttached()
  await page.screenshot({path:test.info().outputPath('stored-product-documents.png')})
  await context.close()
 })
}
