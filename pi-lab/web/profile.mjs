// Allow only lab extension tools. Keep the SDK's built-in tools disabled.
export const browserTools = Object.freeze([
  'lab_display',
  'lab_draft',
  'lab_flow',
  'lab_gather',
  'lab_governance',
  'lab_mass_spec',
  'lab_navigate',
  'lab_plate',
  'lab_preview',
  'lab_propose',
  'lab_python',
  'lab_qpcr',
  'lab_query',
])

export function transcript(messages, budget = 12000) {
  const rows = messages.map(({ role, text }) => ({ role, text }))
  const first = rows.find((row) => row.role === 'user')
  const selected = []
  if (first && JSON.stringify(first).length < budget / 2) selected.push(first)
  for (const row of rows.reverse()) {
    if (row === first) continue
    if (JSON.stringify([...selected, row]).length > budget) continue
    selected.splice(selected[0] === first ? 1 : 0, 0, row)
  }
  return JSON.stringify(selected)
}
