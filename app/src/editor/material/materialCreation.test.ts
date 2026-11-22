import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import { ensureOntologyMaterial, findSavedMaterial, ontologyMaterialId, rememberMaterialSpelling } from './materialCreation'

const ontology = { kind: 'ontology' as const, namespace: 'NCIT', id: 'NCIT:C185409', label: "Dulbecco's Modified Eagle Medium" }
afterEach(() => { vi.restoreAllMocks() })
it('finds a saved ontology material under its actual local id without creating or changing it',async()=>{
 vi.spyOn(apiClient,'searchMaterials').mockResolvedValue({items:[{recordId:'MAT-lab-medium',kind:'material',title:'Lab medium',category:'concept-only'}]})
 vi.spyOn(apiClient,'getRecord').mockResolvedValue({recordId:'MAT-lab-medium',schemaId:'material',payload:{kind:'material',name:'Lab medium',class:[ontology]}})
 const create=vi.spyOn(apiClient,'createRecord'),update=vi.spyOn(apiClient,'updateRecord')
 await expect(findSavedMaterial(ontology.label,ontology)).resolves.toEqual({kind:'record',type:'material',id:'MAT-lab-medium',label:'Lab medium'})
 expect(create).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled()
})
it('reuses an exact saved synonym but never auto-binds a partial name or a different ontology identity',async()=>{
 vi.spyOn(apiClient,'searchMaterials').mockResolvedValue({items:[{recordId:'MAT-dmem',kind:'material',title:ontology.label,category:'concept-only'}]})
 vi.spyOn(apiClient,'getRecord').mockResolvedValue({recordId:'MAT-dmem',schemaId:'material',payload:{kind:'material',name:ontology.label,synonyms:['DMEM'],class:[ontology]}})
 await expect(findSavedMaterial(' dmem ')).resolves.toMatchObject({id:'MAT-dmem'})
 await expect(findSavedMaterial('medium')).resolves.toBeNull()
 await expect(findSavedMaterial(ontology.label,{...ontology,id:'NCIT:other'})).resolves.toBeNull()
})
it('keeps competing saved identities as an explicit choice instead of arbitrarily filling a form',async()=>{
 vi.spyOn(apiClient,'searchMaterials').mockResolvedValue({items:['one','two'].map(id=>({recordId:id,kind:'material',title:'DMEM',category:'concept-only'}))})
 vi.spyOn(apiClient,'getRecord').mockImplementation(async id=>({recordId:id,schemaId:'material',payload:{kind:'material',name:'DMEM',class:[ontology]}}))
 await expect(findSavedMaterial('DMEM')).resolves.toBeNull()
})
it('creates only the selected ontology concept on explicit acceptance and reuses its identity after a lost response', async () => {
  const id = ontologyMaterialId(ontology)
  const missing = new ApiError({ status: 404, code: 'not_found', message: 'Missing' })
  const saved = { recordId: id, schemaId: 'material', payload: { kind: 'material', name: ontology.label, class: [ontology] }, meta: { contentSha: 'r1' } }
  vi.spyOn(apiClient, 'getRecord').mockRejectedValueOnce(missing).mockResolvedValue(saved)
  const create = vi.spyOn(apiClient, 'createRecord').mockResolvedValue({ record: saved, validation: { valid: true, errors: [] }, lint: { passed: true, diagnostics: [] } })
  await ensureOntologyMaterial(ontology)
  await ensureOntologyMaterial(ontology)
  expect(create).toHaveBeenCalledTimes(1)
  expect(create.mock.calls[0]?.[1]).toMatchObject({ kind: 'material', class: [ontology] })
  expect(create.mock.calls[0]?.[1]).not.toHaveProperty('vendor')
})
it('refuses a conflicting ontology identity or unavailable store without creating another record', async () => {
  const create = vi.spyOn(apiClient, 'createRecord')
  const get = vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ recordId: ontologyMaterialId(ontology), schemaId: 'material', payload: { kind: 'material', class: [{ ...ontology, id: 'NCIT:other' }] } })
  await expect(ensureOntologyMaterial(ontology)).rejects.toThrow('different ontology')
  get.mockRejectedValue(new Error('Store unavailable'))
  await expect(ensureOntologyMaterial(ontology)).rejects.toThrow('Store unavailable')
  expect(create).not.toHaveBeenCalled()
})

it.each(['material', 'vendor-product'])('remembers a confirmed abbreviation on its exact %s record without replacing other names or provenance', async (kind) => {
  const saved = { recordId: 'selected-record', schemaId: kind, payload: { kind, name: ontology.label, synonyms: ['Old name'], class: [ontology] }, meta: { contentSha: 'r1' } }
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue(saved)
  const update = vi.spyOn(apiClient, 'updateRecord').mockResolvedValue({ record: saved } as never)
  await rememberMaterialSpelling(saved.recordId, ' DMEM ')
  expect(update).toHaveBeenCalledWith(saved.recordId, { ...saved.payload, synonyms: ['Old name', 'DMEM'] }, expect.objectContaining({ expectedSha: 'r1' }))
})

it('reuses an already remembered spelling without rewriting its revision', async () => {
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ recordId: 'MAT-dmem', schemaId: 'material', payload: { name: ontology.label, synonyms: ['DMEM'] }, meta: { contentSha: 'r1' } })
  const update = vi.spyOn(apiClient, 'updateRecord')
  await rememberMaterialSpelling('MAT-dmem', ' dmem ')
  expect(update).not.toHaveBeenCalled()
})

it('reports a failed name save rather than claiming the lab learned the abbreviation', async () => {
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ recordId: 'MAT-dmem', schemaId: 'material', payload: { name: ontology.label }, meta: { contentSha: 'r1' } })
  vi.spyOn(apiClient, 'updateRecord').mockRejectedValue(new Error('Record changed'))
  await expect(rememberMaterialSpelling('MAT-dmem', 'DMEM')).rejects.toThrow('Record changed')
})
