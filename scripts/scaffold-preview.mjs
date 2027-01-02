// Write a self-contained, deliberately small elapsed-time example.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const [id, parent = 'components'] = process.argv.slice(2)
if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id ?? '') || id.length > 48)
  throw Error('Use a lowercase component ID of up to 48 characters.')
const dir = join(parent, id)
mkdirSync(dir)
const write = (name, body) => writeFileSync(join(dir, name), body, { flag: 'wx' })
const operation = 'bundle_' + id.replaceAll('-', '_')
write(
  'component.yaml',
  `format: 1
id: "${id}"
version: 1.0.0
owner: Local lab
title: Elapsed time
description: Subtract two timestamps in integer Unix seconds. No timezone conversion.
terms: [elapsed time, duration]
operations:
  - name: ${operation}
    inputs: input.yaml
    outputs: output.yaml
    rules: rules.yaml
`,
)
write(
  'input.yaml',
  `start: {type: integer, label: Start in Unix seconds}
end: {type: integer, label: End in Unix seconds}
`,
)
write('output.yaml', 'elapsed: {type: integer, label: Elapsed time, unit: s}\n')
write(
  'rules.yaml',
  `constraints:
  - {left: start, test: lt, right: end, code: invalid_order, message: End must follow start.}
steps:
  - {as: difference, op: subtract, left: end, right: start}
bindings: {elapsed: difference}
`,
)
console.log('Created', dir, operation)
