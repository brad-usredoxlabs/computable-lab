import { IndexManager } from '../index/IndexManager.js'
import { SourceReadService } from '../security/SourceReadService.js'
import { bindingsToAnsweredSlots } from '../ai/AgentOrchestrator.js'
import { expect, it } from 'vitest'
import { recordHarness } from '../contracts/recordHarness.js'
import { createRecordStore } from '../store/RecordStoreImpl.js'
import { resolveSeedRecordsDir } from '../index/seedRecordsDir.js'
import { planningDefinitions } from './labwareTemplates.js'
import { searchLabwareDefinitions } from '../api/labwareDefinitionSearch.js'
import { createLabwareLookup } from '../ai/compiler/labwareLookup.js'
import {
  foldAnswersIntoShorthand,
  compileShorthandDeterministically,
  parseShorthandForChat,
  shorthandResultFromCompile,
} from '../ai/shorthandChat.js'

it.each([false, true])(
  'plans from the catalog with installed seeds=%s',
  async (installed) => {
    const f = await recordHarness()
    try {
      const { ctx } = f
      const store = createRecordStore(ctx.repoAdapter, ctx.validator, ctx.lintEngine, {
        catalogDefaults: planningDefinitions(),
        ...(installed ? { seedDir: resolveSeedRecordsDir()! } : {}),
      })
      const index = new IndexManager(ctx.repoAdapter, { catalogDefaults: planningDefinitions() })
      await index.rebuild(installed ? resolveSeedRecordsDir() : '')
      const view = await new SourceReadService(store, index).view({ userId: 'USR-CONTRACT' })
      expect(await view.store.get('lbw-def-generic-flask-t25')).toBeTruthy()
      const definitions = await view.store.list({ kind: 'labware-definition' })
      for (const def of planningDefinitions()) {
        expect(definitions.filter((d) => d.recordId === def.recordId)).toHaveLength(1)
        expect((await store.get(def.recordId))?.recordId).toBe(def.recordId)
      }
      expect((await searchLabwareDefinitions({ store, q: 'T25 flask' })).hits[0]?.offerable).toBe(true)
      for (const form of ['liquid', 'powder']) {
        const hit = (await searchLabwareDefinitions({store, q: 'Vendor '+form+' product bottle'})).hits[0]
        expect(hit).toMatchObject({offerable:true, definitionId:'vendor_'+form+'_product_bottle',topology:{addressing:'single'}})
        expect(hit?.capacity).toBeUndefined()
      }
      expect(await store.list({ kind: 'labware-instance' })).toHaveLength(0)
      if (!installed) return
      const yaml =
        'intentId: move\nactions:\n  - move_labware: {labware: T25 flask, instrument: "37 degree, 5% CO2 incubator", from: equipment, to: bench}'
      const compile = async (
        text: string,
        answeredSlots: Array<{ label: string; recordId: string; recordLabel: string }> = [],
      ) => {
        const result = await compileShorthandDeterministically(parseShorthandForChat(text), {
          store,
          answeredSlots,
          searchLabwareByHint: createLabwareLookup(store),
        })
        return shorthandResultFromCompile(result!, text, 'review', [])
      }
      const draft = await compile(yaml)
      const question = draft.clarificationRequests![0]!
      const option = question.options![0]!
      const folded = foldAnswersIntoShorthand(
        { yaml, doc: parseShorthandForChat(yaml), clarifications: [question.unresolvedFact!] },
        [{ requestId: question.id, optionId: option.id, label: option.label, ref: option.ref }],
      )!
      const ready = await compile(folded.yaml, await bindingsToAnsweredSlots(folded.bindings, store))
      expect(draft.clarificationRequests).toHaveLength(1)
      expect(draft.clarificationRequests?.[0]?.options?.[0]?.id).toBe('EQP-INCUBATOR')
      expect(ready.events?.[0]?.details).toMatchObject({ from: 'equipment:EQP-INCUBATOR', to: 'bench' })
      expect(ready.resolvedLabwares?.[0]?.recordId).toBe('lbw-def-generic-flask-t25')
    } finally {
      await f.close()
    }
  },
  60000,
)

it('prefers the workspace copy of a generic definition in picker results', async () => {
  const definition = planningDefinitions().find(d => d.recordId === 'lbw-def-generic-flask-t25')!
  const local = {
    ...definition,
    meta: { ...definition.meta, commitSha: 'workspace-revision' },
    payload: { ...definition.payload, display_name: 'Our flask' },
  }
  const result = await searchLabwareDefinitions({ store: { list: async () => [local] } as never, q: 'Our flask' })
  expect(result.hits.map(hit => hit.recordId)).toEqual([definition.recordId])
})
