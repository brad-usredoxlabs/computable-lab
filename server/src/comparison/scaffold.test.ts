import { it, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadBundles } from '../compiler/bundles.js'

it('discovers and checks a standalone scaffold in an empty component root', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-guide-'))
  try {
    execFileSync(process.execPath, ['../scripts/scaffold-preview.mjs', 'elapsed-time', dir])
    const registry = loadBundles(dir)
    const operation = 'bundle_elapsed_time'
    expect(registry.list()).toMatchObject([{ operation }])
    expect(await registry.request({ operation, inputs: { start: 100, end: 120 } })).toMatchObject({
      output: { elapsed: 20 },
      executionAuthorized: false,
    })
    expect(await registry.request({ operation, inputs: { start: 121, end: 120 } })).toHaveProperty(
      'diagnostics',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
