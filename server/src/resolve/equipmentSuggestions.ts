import type { RecordStore } from '../store/types.js'
import type { ScientistIntentUnresolvedFact } from '../compiler/scientistIntent/types.js'
import { defaultScientistIntentVocabulary } from '../compiler/scientistIntent/vocabulary.js'

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKC')
    .match(/[\p{L}\p{N}]+/gu) ?? []

// A label or alias embedded in a longer requirement suggests an identity.
// Never treat the remaining qualifiers as proven capabilities or setpoints.
export async function suggestEquipment(facts: readonly ScientistIntentUnresolvedFact[], store: RecordStore) {
  const vocab = defaultScientistIntentVocabulary()
  let records: ReturnType<RecordStore['list']> | undefined
  return Promise.all(
    facts.map(async (fact) => {
      const loc = fact.actionLocation
      if (
        !loc?.action ||
        fact.reason !== 'unknown-noun' ||
        fact.candidates?.some((c) => c.ref) ||
        !vocab.argContracts(loc.action).some((c) => c.name === loc.argument && c.domain === 'instrument')
      )
        return fact
      const phrase = ' ' + words(fact.label).join(' ') + ' '
      records ??= store.list({ kind: 'equipment' }).catch(() => [])
      const candidates = (await records)
        .flatMap((record) => {
          const p = record.payload as Record<string, unknown>
          const name = p.name ?? p.title
          if (typeof name !== 'string') return []
          const aliases = [
            name,
            ...[p.keywords, p.synonyms, p.aliases].flatMap((a) => (Array.isArray(a) ? a : [])),
          ]
          const lengths = aliases.flatMap((alias) => {
            if (typeof alias !== 'string') return []
            const key = words(alias).join(' ')
            return key.length > 2 && /\p{L}/u.test(key) && phrase.includes(' ' + key + ' ')
              ? [key.length]
              : []
          })
          if (!lengths.length) return []
          return [
            { label: name, ref: record.recordId, confidence: Math.max(...lengths) / phrase.trim().length },
          ]
        })
        .sort((a, b) => b.confidence - a.confidence)
      return candidates.length ? { ...fact, reason: 'ambiguous-noun' as const, candidates } : fact
    }),
  )
}
