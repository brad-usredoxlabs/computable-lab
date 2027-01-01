import { useCallback, useEffect, useState } from 'react'
import { apiClient, type LabSettings } from '../shared/api/client'
import { PolicyBundleSelector } from '../components/settings/PolicyBundleSelector'

export function LabControls({ onChanged }: { onChanged?: () => void }) {
  // Lab settings state
  const [labSettings, setLabSettings] = useState<LabSettings | null>(null)
  const [labSettingsLoading, setLabSettingsLoading] = useState(true)
  const [labSettingsError, setLabSettingsError] = useState<string | null>(null)

  // Load lab settings
  useEffect(() => {
    let cancelled = false
    async function loadLabSettings() {
      try {
        const settings = await apiClient.getLabSettings()
        if (!cancelled) setLabSettings(settings)
      } catch (err) {
        if (!cancelled) setLabSettingsError(err instanceof Error ? err.message : 'Failed to load lab settings')
      } finally {
        if (!cancelled) setLabSettingsLoading(false)
      }
    }
    loadLabSettings()
    return () => {
      cancelled = true
    }
  }, [])

  // Handle policy bundle change
  const handlePolicyBundleChanged = useCallback(
    async (bundleId: string) => {
      try {
        const updated = await apiClient.patchLabSettings({ policyBundleId: bundleId })
        setLabSettings(updated)
        onChanged?.()
        setLabSettingsError(null)
      } catch (err) {
        // Surface the SERVER's reason (actionable 400 naming the bad bundle id +
        // known ids, or the 403 FORBIDDEN denial) in the existing labSettingsError
        // state — the same red info-row the section already renders, not an alert.
        setLabSettingsError(err instanceof Error ? err.message : 'Failed to update policy bundle')
      }
    },
    [onChanged],
  )

  return (
    <>
      {labSettingsLoading ? (
        <div className="info-row">
          <span className="info-row__value">Loading...</span>
        </div>
      ) : (
        <>
          {/* FIX-RUN-1 (adversarial defect 5): a refusal must NOT replace
                  the bundle control. The error renders as a row ABOVE the
                  selector so the sandbox->regulated->sandbox round trip can be
                  retried on the same page; the next attempt clears it (success
                  path sets labSettingsError to null). */}
          {labSettingsError && (
            <div className="info-row" data-testid="lab-settings-error" role="alert">
              <span className="info-row__value" style={{ color: '#c92a2a' }}>
                {labSettingsError}
              </span>
            </div>
          )}
          {labSettings ? (
            <PolicyBundleSelector
              currentBundleId={labSettings.policyBundleId}
              bundles={labSettings.availablePolicyBundles ?? []}
              onBundleChanged={handlePolicyBundleChanged}
            />
          ) : (
            <div className="info-row">
              <span className="info-row__value">Not configured</span>
            </div>
          )}
        </>
      )}
    </>
  )
}
