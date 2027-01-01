// Read-only. Use published metadata only, even if a Pi session exists in the environment.
import { client } from '../../pi-lab/client.js'

const lab = client({ api: process.argv[2] || 'http://127.0.0.1:5223/api', session: '' })
const { rows } = await lab.query({ query: 'SHOW COMPONENTS;' })
const destinations = await lab.destinations()
const operations = rows.flatMap(component =>
  component.operations.map(op => ({ component: component.id, ...op })))
function counts(items, key) {
  return Object.fromEntries(Object.entries(Object.groupBy(items, item => item[key]))
    .map(([label, entries]) => [label, entries.length]))
}
const previews = []
for (const { id, revision } of operations.filter(op => op.acceptance === 'preview')) {
  // Omit inputs so this only inspects the published contract.
  const contract = await lab.preview({ operation: id, revision })
  if (!revision || contract.revision !== revision || contract.executionAuthorized !== false)
    throw Error('Unexpected revision or authorization on ' + id)
  previews.push(id)
}
console.log(JSON.stringify({
  components: counts(rows, 'source'),
  operationDeclarations: counts(operations, 'acceptance'),
  previewContractsVerified: previews,
  nativeUserRequestDeclarations: operations.filter(op => op.acceptance === 'user-request')
    .map(({ component, id }) => component + '/' + id),
  directDestinations: destinations.filter(d => !d.prerequisite).length,
  prerequisites: destinations.filter(d => d.prerequisite).length,
  scope: 'Inventory and preview metadata only. No actor-specific readiness or permission inferred.',
}, null, 2))
