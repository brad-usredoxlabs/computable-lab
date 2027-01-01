import { describe, expect, it } from 'vitest'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { createLabSettingsHandlers } from './LabSettingsHandlers.js'
import { PolicyBundleService } from '../../policy/PolicyBundleService.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

describe('LabSettingsHandlers.availablePolicyBundles', () => {
  it('lists bundles from the service, presentation fields only, sorted by level', async () => {
    const svc = new PolicyBundleService()
    svc.loadFromDir(resolve(__dirname, '../../../../schema/core/policy-bundles'))
    const h = createLabSettingsHandlers({ getAppConfig: () => ({ lab: { materialTracking: { mode: 'relaxed', allowAdHocEventInstances: true }, policyBundleId: 'POL-NOTEBOOK' } } as any), bundleService: svc })
    const out = await h.getLabSettings({} as any, { send: (b: any) => b } as any)
    expect(out.availablePolicyBundles.map((b: any) => b.id)).toEqual(['POL-SANDBOX', 'POL-NOTEBOOK', 'POL-TRACKED', 'POL-REGULATED'])
    expect(out.availablePolicyBundles[0]).not.toHaveProperty('settings')
  })
  it('empty-lists availablePolicyBundles when no bundle service is wired', async () => {
    const h = createLabSettingsHandlers({ getAppConfig: () => undefined })
    const out = await h.getLabSettings({} as any, { send: (b: any) => b } as any)
    expect(out.availablePolicyBundles).toEqual([])
  })
})
