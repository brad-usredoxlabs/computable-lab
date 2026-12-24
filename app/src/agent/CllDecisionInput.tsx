import { useEffect, useState } from 'react'
import { apiClient } from '../shared/api/client'
import type { AiClarificationRequest } from '../types/ai'

// Suggestions only edit the field. Submit still sends ordinary typed values with the original request ID.
export function CllDecisionInput({
  decision,
  label,
  disabled,
  onChange,
}: {
  decision: NonNullable<AiClarificationRequest['cllDecision']>
  label: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const [value, setValue] = useState('')
  const [focused, setFocused] = useState(false)
  const [hits, setHits] = useState<string[]>([])
  const [existing, setExisting] = useState(false)
  const format = decision.role === 'targetFormat'
  const labware = !format && (decision.expected === 'labware' || decision.labwareLabel)
  const query = value.trim()
  useEffect(() => {
    if (!labware || !focused || disabled || query.length < 2 || query.startsWith('@')) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const response = await apiClient.searchLabwareDefinitions({ q: query, limit: 5 })
        if (active)
          setHits(
            response.hits.map((hit) => hit.label.trim()).filter((name) => name && !name.startsWith('@')),
          )
      } catch {
        if (active) setHits([])
      }
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [query, labware, focused, disabled])
  const change = (text: string) => {
    setHits([])
    setValue(text)
    onChange(existing && text.trim() ? 'Existing plate: ' + text.trim() : text.trim())
  }
  const choices = (names: string[], title: string) =>
    names.length > 0 && (
      <div>
        <small>{title}</small>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[...new Set(names)].map((name) => (
            <button
              key={name}
              type="button"
              disabled={disabled}
              className="chat-clarification-card__option"
              aria-pressed={query === name}
              onClick={() => {
                setFocused(false)
                change(name)
              }}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
    )
  const integer = decision.expected === 'positive_integer'
  const volume = decision.role === 'volumeUl' || decision.role === 'finalWellVolumeUl'
  return (
    <>
      {format && decision.existingTarget && (
        <div className="cll-fields__modes">
          {['New plate', 'Use existing plate'].map((name, index) => (
            <button
              type="button"
              className="chat-clarification-card__option"
              key={name}
              disabled={disabled}
              aria-pressed={existing === Boolean(index)}
              onClick={() => {
                if (existing === Boolean(index)) return
                setExisting(Boolean(index))
                change('')
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {format && !existing && choices(decision.suggestions ?? [], 'Suggested formats')}
      <input
        type="text"
        aria-label={existing ? 'Existing plate name' : label}
        aria-invalid={decision.error ? true : undefined}
        className="message-log__clarification-search"
        data-testid="parameter-answer-input"
        autoComplete="off"
        disabled={disabled}
        value={value}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          setFocused(true)
          change(e.target.value)
        }}
        inputMode={integer ? 'numeric' : volume ? 'decimal' : 'text'}
        placeholder={
          format
            ? existing
              ? 'Plate name…'
              : 'Enter a format…'
            : labware
              ? 'Type a name or search labware…'
              : decision.expected === 'factor'
                ? 'Factor or ratio'
                : integer
                  ? 'Whole number'
                  : volume
                    ? 'Volume in µL'
                    : decision.expected === 'milestone'
                      ? 'Type a stage or time…'
                      : 'Type your answer…'
        }
      />
      {format && existing && choices(decision.deckNames ?? [], 'From this deck')}
      {format && (
        <small>
          {existing ? 'Plate identity still needs verification.' : 'Format only. No plate will be created.'}
        </small>
      )}
      {!format && choices(decision.suggestions ?? [], labware ? 'From this deck' : 'Suggested stages')}
      {labware && choices(hits, 'Labware definitions')}
      {labware && <small>Names describe the design. Physical plate identity still needs verification.</small>}
    </>
  )
}
