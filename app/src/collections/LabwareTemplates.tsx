import { useEffect, useState } from 'react'
import { apiClient } from '../shared/api/client'
import type { AiClarificationAnswer, AiClarificationRequest } from '../types/ai'

import type { LabwareTemplate as Template } from '../types/labware'
export type { LabwareTemplate as Template } from '../types/labware'

export const LABWARE_DEFINITION_SCHEMA =
  'https://computable-lab.com/schema/computable-lab/labware-definition.schema.yaml'

export function useTemplates() {
  const [templates, setTemplates] = useState<Template[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const result = await apiClient.labwareTemplates()
        if (active) setTemplates(result.templates)
      } catch {
        if (active) setError('Could not load registry templates. Custom layout is still available.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [])
  return { templates, error }
}

export async function adoptDefinition({ definition }: Template) {
  const { record } = await apiClient.createRecord(LABWARE_DEFINITION_SCHEMA, definition)
  if (record.recordId !== definition.recordId)
    throw new Error('Check the saved definition before continuing.')
  return record
}

const normalize = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[-_\s]+/g, ' ')

export function TemplateAnswer({
  request,
  disabled,
  onPick,
}: {
  request: AiClarificationRequest
  disabled?: boolean
  onPick: (answer: AiClarificationAnswer) => void
}) {
  const { templates } = useTemplates()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const query = normalize(request.absence?.mention ?? request.query ?? '')
  const matches = templates.filter(({ definition: d }) =>
    [d.display_name, d.id, d.display_name.replace(/^Generic /i, '')].some(
      (name) => normalize(name) === query,
    ),
  )
  const template = matches[0]
  if (!template || matches.length !== 1 || template.local === null) return null
  const { recordId, display_name: label } = template.definition
  const local = template.local || saved === recordId
  async function pick(item: Template) {
    setBusy(true)
    setError('')
    try {
      if (!local) await adoptDefinition(item)
      setSaved(recordId)
      onPick({
        requestId: request.id,
        label,
        ref: { kind: 'record', type: 'labware-definition', id: recordId },
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the definition.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <button type="button" disabled={disabled || busy} onClick={() => void pick(template)}>
        {local ? 'Use ' : 'Save and use '}
        {label} definition
      </button>
      <small> Definition only. Physical inventory stays unchanged.</small>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
