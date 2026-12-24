import { useState } from 'react'
import type { CllDesign } from '../types/ai'
import type { ChatLogProps } from './ChatLog'

export function InventoryLink({
  offer,
  submit,
  disabled,
}: {
  offer: NonNullable<CllDesign['inventory']>
  submit: NonNullable<ChatLogProps['onClarificationSubmit']>
  disabled: boolean
}) {
  const [id, setId] = useState('')
  const plate = offer.plates.find((p) => p.recordId === id)

  return (
    <details>
      <summary>Link physical plate (optional)</summary>
      <p>Link this draft to an inventory record without reserving the plate.</p>
      {offer.unavailable ? (
        <p>Inventory is currently unavailable.</p>
      ) : !offer.plates.length ? (
        <p>No matching available plate in accessible inventory.</p>
      ) : (
        <>
          <select
            aria-label="Destination inventory"
            disabled={disabled}
            value={id}
            onChange={(e) => setId(e.target.value)}
            style={{ maxWidth: '100%' }}
          >
            <option value="">Choose a plate…</option>
            {offer.plates.map((p) => (
              <option key={p.recordId} value={p.recordId}>
                {p.label} · {p.recordId}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!plate || disabled}
            onClick={() => {
              if (plate)
                submit(
                  'Link destination plate ' + plate.recordId + '.',
                  [{ requestId: offer.requestId, value: plate.recordId, label: plate.label }],
                  [],
                )
            }}
          >
            Link plate
          </button>
        </>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() =>
          submit(
            'Refresh available plates.',
            [{ requestId: offer.requestId + '-refresh', value: 'refresh', label: 'Refresh' }],
            [],
          )
        }
      >
        Refresh inventory
      </button>
    </details>
  )
}
