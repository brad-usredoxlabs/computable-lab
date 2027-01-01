import type { Entry, Statement } from './history'

// No real project identifiers or network references. The same projection renders both views.
function day(dayOfMonth: number, item: Omit<Statement, 'questionId'>, recordedBy = 'Alex'): Entry {
  return { ...item, ...(item.type === 'question' ? {} : { questionId: 'sites' }),
    recordedBy, recordedAt: new Date(Date.UTC(2026, 2, dayOfMonth, 12)).toISOString() }
}
export const twoSites = [
  day(1, { type: 'question', id: 'sites', text: 'Why does Site B report higher values?' }),
  day(2, { type: 'hypothesis', id: 'site', text: 'The site alone explains the difference.' }),
  day(2, { type: 'hypothesis', id: 'reporting', text: 'The two reporting systems represent values differently.' }, 'Sam'),
  day(3, { type: 'prediction', id: 'persist', text: 'The difference will persist among comparable records.', basis: ['site'] }),
  day(6, { type: 'observation', id: 'a', text: 'Experiment A · Pooled records show higher values at Site B.' }),
  day(7, { type: 'interpretation', id: 'a-result', text: 'The pooled result fits both explanations.', basis: ['a'],
    assessment: { hypothesisId: 'site', bearing: 'inconclusive' } }),
  day(10, { type: 'observation', id: 'b', text: 'Experiment B · The difference disappears during the short period with a shared reporting system.' }),
  day(11, { type: 'interpretation', id: 'b-result', text: 'The shared period was short. A time effect could explain the result.', basis: ['b', 'persist'],
    assessment: { hypothesisId: 'site', bearing: 'challenges' } }, 'Sam'),
  day(16, { type: 'observation', id: 'c', occurredOn: '2026-03-05',
    text: 'Experiment C · Two exports disagree. Both came from the same observations.' }),
  day(17, { type: 'interpretation', id: 'c-result', text: 'The export discrepancy accounts for part of the pooled difference. The exports share an origin and cannot count as independent observations.',
    basis: ['a', 'c'], assessment: { hypothesisId: 'reporting', bearing: 'supports' } }),
  day(18, { type: 'hypothesis', id: 'narrow', revises: 'site', text: 'A site effect may explain some of the remaining difference.',
    rationale: 'The reporting effect rules out site as the sole explanation.', basis: ['b-result', 'c-result'] }),
  day(19, { type: 'decision', id: 'decision', text: 'Withdraw the original site-only explanation. Keep the pooled result.', basis: ['narrow', 'c-result'] }),
  day(20, { type: 'gap', id: 'gap', text: 'Which older records have a verifiable reporting history?', basis: ['c'] }),
  day(21, { type: 'intent', id: 'next', text: 'Determine how much difference remains among records with verified reporting histories.', basis: ['gap', 'decision'] }),
]
