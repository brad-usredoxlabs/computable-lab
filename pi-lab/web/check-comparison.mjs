// Scripted extension check. Uses the same Pi dependencies as the web worker.
import { createJiti } from 'jiti'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const alias = Object.fromEntries(
  ['typebox', '@earendil-works/pi-tui'].map((name) => [name, fileURLToPath(import.meta.resolve(name))]),
)
const { default: install, rangeText } = await createJiti(import.meta.url, { alias, tryNative: false }).import(
  '../index.js',
)
const tools = new Map()
const commands = new Map()
let shown
install({
  registerTool: (t) => tools.set(t.name, t),
  registerCommand: (id, c) => commands.set(id, c),
  registerMessageRenderer() {},
  on() {},
  sendMessage: (m) => {
    shown = m
  },
})
const { query, inputs, expected } = JSON.parse(readFileSync(0, 'utf8'))
const call = (name, args) => tools.get(name).execute('test', args, undefined, undefined, {})
const preview = await call('lab_preview', { operation: 'bundle_reference_comparison', inputs })
assert.deepEqual(JSON.parse(preview.content[0].text), expected)
const read = await call('lab_query', { query })
await commands.get('lab-read').handler(query, {
  ui: {
    notify: (message) => {
      throw Error(message)
    },
  },
})
assert.deepEqual(JSON.parse(shown.content), JSON.parse(read.content[0].text))
assert.ok(shown.details.pins.some((p) => p.recordId === 'ASN-A'))
assert.match(rangeText(shown.content), /above.*distance 2 mg\/L[\s\S]*instrument mismatch/)
process.stdout.write(shown.content)
