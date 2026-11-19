import { test, expect, type Locator } from '@playwright/test'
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

for(const theme of ['light','dark'])for(const viewport of [{width:390,height:844},{width:320,height:568}]){
 test(`vendor source review, ontology links and stored SDS at ${viewport.width}px (${theme})`,async({browser,baseURL})=>{
  const context=await browser.newContext({baseURL,viewport,isMobile:true,hasTouch:true,acceptDownloads:true})
  const page=await context.newPage();let accepted=false,oldCreates=0,extractions=0,compiledBody:any,savedLinks:any[]=[]
  await page.addInitScript(theme=>{localStorage.setItem('cl.currentUserId','USR-BRAD');localStorage.setItem('cl-theme',theme)},theme)
  await page.route('**/api/**',async route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/api/config')return route.fulfill({json:{integrations:{exa:{enabled:true}}}})
   if(path==='/api/materials/search'||path==='/api/materials/formulations/summary')return route.fulfill({json:{items:[]}})
   if(path==='/api/resolve')return route.fulfill({json:{candidates:[]}})
   if(path==='/api/vendor/exa/search')return route.fulfill({json:{configured:true,items:[{id:'vendor-hit',title:'Vendor fixture Clofibrate',url:'https://vendor.example/clofibrate',category:'catalog',source:'exa'}]}})
   if(path==='/api/vendor/exa/from'){oldCreates++;return route.fulfill({status:400,json:{error:'Premature materialization'}})}
   if(path==='/api/vendor-product-intake/policy')return route.fulfill({json:policy})
   if(path==='/api/vendor-product-intake'){extractions++;return route.fulfill({json:{extractionId:'XDR-browser',policy,ontologyLinks:savedLinks,candidate:{facts,warnings:[]},sources,warnings:[],compiled:{draftId:'DRAFT-browser',revision:1,reviewHash:'initial-review',canAccept:true,diagnostics:[],result:{materialId,productId,label:'Clofibrate'}}}})}
   if(path==='/api/ontology/search'){
    const ontologies=new URL(route.request().url()).searchParams.get('ontologies')
    return route.fulfill({json:{results:ontologies==='uberon'?[{id:'UBERON:0002107',label:'liver',namespace:'uberon',uri:'http://purl.obolibrary.org/obo/UBERON_0002107'}]:ontologies==='ncbitaxon'?[{id:'NCBITaxon:9606',label:'Homo sapiens',namespace:'ncbitaxon',uri:'http://purl.obolibrary.org/obo/NCBITaxon_9606'}]:[{id:'CHEBI:3750',label:'clofibrate',namespace:'chebi',uri:'http://purl.obolibrary.org/obo/CHEBI_3750'},{id:'NCIT:C616',label:'Clofibrate identity alternative',namespace:'ncit',uri:'http://purl.obolibrary.org/obo/NCIT_C616'}]}})
   }
   if(path==='/api/drafts/compile'){compiledBody=route.request().postDataJSON();return route.fulfill({json:{draftId:'DRAFT-browser',revision:1,reviewHash:'browser-review',canAccept:true,diagnostics:[],result:{materialId,productId,label:'Clofibrate'}}})}
   if(path==='/api/drafts/accept'){accepted=true;savedLinks=compiledBody.intent.ontologyLinks;return route.fulfill({json:{materialId,productId,label:'Clofibrate'}})}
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
  await expectContrast(page.getByRole('textbox',{name:'CAS number',exact:true}))
  expect(accepted).toBe(false);expect(oldCreates).toBe(0)
  await expect(page.getByTestId('harness-chat-pane')).toBeAttached()
  await page.getByRole('combobox',{name:'Ontology role',exact:true}).selectOption('species')
  await page.getByRole('textbox',{name:'Search From organism ontology',exact:true}).fill('human')
  const organismResult=page.getByRole('button',{name:/Homo sapiens/})
  await expect(organismResult).toBeVisible();await expectContrast(organismResult)
  expect(await organismResult.evaluate(element=>getComputedStyle(element).borderTopStyle)).toBe('solid')
  await organismResult.tap()
  await expect(page.getByRole('textbox',{name:'From organism ontology link',exact:true})).toHaveValue('Homo sapiens')
  await page.getByRole('button',{name:'Add another ontology link',exact:true}).tap()
  await page.getByRole('combobox',{name:'Ontology role',exact:true}).selectOption('tissue')
  await page.getByRole('textbox',{name:'Search From tissue ontology',exact:true}).fill('liver')
  await page.getByRole('button',{name:/liver/}).tap()
  await expect(page.getByRole('textbox',{name:'From tissue ontology link',exact:true})).toHaveValue('liver')
  await page.getByRole('button',{name:'Add another ontology link',exact:true}).tap()
  await page.getByRole('combobox',{name:'Ontology role',exact:true}).selectOption('identity')
  await page.getByRole('textbox',{name:'Search Primary identity (I am) ontology',exact:true}).fill('clofibrate')
  await page.getByRole('button',{name:/clofibrate CHEBI:3750/}).tap()
  await expect(page.getByRole('textbox',{name:'Primary identity (I am) ontology link',exact:true})).toHaveValue('clofibrate')
  await page.getByRole('button',{name:'Change primary identity',exact:true}).tap()
  await page.getByRole('textbox',{name:'Search Primary identity (I am) ontology',exact:true}).fill('clofibrate')
  await page.getByRole('button',{name:/Clofibrate identity alternative NCIT:C616/}).tap()
  await expect(page.getByRole('textbox',{name:'Primary identity (I am) ontology link',exact:true})).toHaveValue('Clofibrate identity alternative')
  await expect(page.getByRole('textbox',{name:'From tissue ontology link',exact:true})).toHaveValue('liver')
  await expectContrast(page.getByRole('textbox',{name:'From organism ontology link',exact:true}))
  await page.getByRole('textbox',{name:'From organism ontology link',exact:true}).scrollIntoViewIfNeeded()
  await page.screenshot({path:test.info().outputPath('ontology-links-'+theme+'.png')})
  await page.getByRole('textbox',{name:'Catalog number',exact:true}).fill('CAT-123-REVIEWED')
  const review=page.getByRole('button',{name:'Review mapped fields',exact:true})
  await expect(review).toBeInViewport({ratio:1});await review.tap()
  await expect(page.getByRole('button',{name:'Save product and return',exact:true})).toBeEnabled()
  expect(compiledBody.intent.ontologyLinks.map((link:any)=>link.role)).toEqual(['species','tissue','identity'])
  expect(compiledBody.intent.ontologyLinks.filter((link:any)=>link.role==='identity')).toEqual([expect.objectContaining({ref:expect.objectContaining({id:'NCIT:C616'})})])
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
  await page.goto('/ingestion/materials?prefillName=clofibrate')
  await page.getByRole('button').filter({hasText:'Vendor fixture Clofibrate'}).tap()
  await expect(page.getByRole('textbox',{name:'From organism ontology link',exact:true})).toHaveValue('Homo sapiens')
  await expect(page.getByRole('textbox',{name:'From tissue ontology link',exact:true})).toHaveValue('liver')
  await expect(page.getByRole('textbox',{name:'Primary identity (I am) ontology link',exact:true})).toHaveValue('Clofibrate identity alternative')
  await context.close()
 })
}

async function expectContrast(locator:Locator){
 const colors=await locator.evaluate(element=>{
  const text=getComputedStyle(element).color
  let node:Element|null=element,background=''
  while(node){const color=getComputedStyle(node).backgroundColor;if(color!=='transparent'&&color!=='rgba(0, 0, 0, 0)'){background=color;break}node=node.parentElement}
  return {text,background}
 })
 const luminance=(color:string)=>{
  const rgb=(color.match(/[\d.]+/g)??[]).slice(0,3).map(Number).map(value=>{const s=value/255;return s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4})
  return .2126*rgb[0]!+.7152*rgb[1]!+.0722*rgb[2]!
 }
 const a=luminance(colors.text),b=luminance(colors.background)
 expect((Math.max(a,b)+.05)/(Math.min(a,b)+.05),JSON.stringify(colors)).toBeGreaterThanOrEqual(4.5)
}
