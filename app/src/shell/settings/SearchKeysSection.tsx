import { useState, type ComponentProps } from 'react'
import { REDACTED } from '../../types/config'
import { EditableSection } from './EditableSection'
import { InfoRow, SecretRow } from './EditRow'
import type { WebSearchSettingsSection } from './WebSearchSettingsSection'

const providers = [
  ['serpapi', 'Google Scholar (SerpApi)', 'https://serpapi.com/manage-api-key'],
  ['semanticScholar', 'Semantic Scholar', 'https://www.semanticscholar.org/product/api'],
  ['openalex', 'OpenAlex', 'https://openalex.org/settings/api'],
] as const
type Provider = (typeof providers)[number][0]

export function SearchKeysSection({
  integrations,
  onSave,
  ...props
}: ComponentProps<typeof WebSearchSettingsSection>) {
  const [draft, setDraft] = useState<Partial<Record<Provider, string>>>({})
  async function save() {
    const patch: Partial<Record<Provider, { apiKey: string }>> = {}
    for (const [id, label] of providers) {
      const raw = draft[id]
      if (raw === undefined) continue
      const key = raw.trim()
      if (key === REDACTED || key.length > 2048 || /\s|^https?:\/\/|\$\{/i.test(key)) {
        throw new Error('Check the ' + label + ' key. Paste only the key, without spaces or URLs.')
      }
      if (key || raw === '') patch[id] = { apiKey: key }
    }
    const result = Object.keys(patch).length ? await onSave({ integrations: patch }) : {}
    setDraft({})
    return result
  }

  return (
    <div id="search-keys" style={{ scrollMarginTop: '5rem' }}>
      <EditableSection
        {...props}
        id="search-keys"
        title="Search API keys"
        onSave={save}
        onCancel={() => setDraft({})}
        readContent={
          <>
            <p>
              These keys are shared by Gather and pi-lab. SerpApi brings Google Scholar results into search.
              The other keys are optional.
            </p>
            {providers.map(([id, label]) => (
              <InfoRow
                key={id}
                label={label}
                value={
                  integrations?.[id]?.apiKey === REDACTED
                    ? 'Configured'
                    : integrations?.[id]?.fromEnvironment
                      ? 'Server environment'
                      : 'Not set'
                }
              />
            ))}
          </>
        }
        editContent={
          <>
            <p>
              Leave fields blank to keep saved keys. Changes apply to the next search for everyone using this
              server.
            </p>
            {providers.map(([id, label, url]) => {
              const removing = draft[id] === ''
              return (
                <div key={id}>
                  <SecretRow
                    label={label}
                    value={draft[id] ?? ''}
                    disabled={props.saving || removing}
                    onChange={(value) => setDraft({ ...draft, [id]: value || undefined })}
                  />
                  <small>
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      Get a {label} key ↗
                    </a>{' '}
                    {integrations?.[id]?.apiKey === REDACTED && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={props.saving}
                        onClick={() => setDraft({ ...draft, [id]: removing ? undefined : '' })}
                      >
                        {removing ? 'Undo removal' : 'Remove saved key'}
                      </button>
                    )}
                  </small>
                </div>
              )
            })}
          </>
        }
      />
    </div>
  )
}
