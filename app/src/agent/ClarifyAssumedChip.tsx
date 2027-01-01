/**
 * ClarifyAssumedChip — L2-CLARIFY-TARGET-1 (Change 2, P6/W11): the editable
 * ASSUMED-VALUE chip on a clarification slot.
 *
 * Rendered when `request.clarifyControl?.kind === 'quantity'` (chosen by THAT
 * field alone — the app holds no policy; the stamp comes from the server, the
 * number from the DATA). Renders the slot label, a numeric input seeded with
 * the assumed value, the unit, an "(assumed)" badge, and the DATA `source`
 * (title + data-source — the value is never bare).
 *
 * NEVER a silent default (never-guess): the slot starts UNANSWERED. Typing in
 * the input, or pressing the approve button, is what answers the slot. Until
 * then the host's Submit stays disabled (the card's `allAnswered` rule).
 * Editing to 250 then approving sends 250 — the APPROVED number, never the
 * assumed one. Clearing the input disables approve (no empty answer).
 *
 * The answer reaches the host through `onAnswer` (wired to the card's
 * `record(request, answer)` — the existing per-slot sink; no new callback, no
 * new state channel, no second Submit).
 */
import { FormulaPanel } from '../knowledge/FormulaPanel'
import { useState } from 'react'
import type { AiClarificationAnswer, AiClarificationRequest } from '../types/ai'

export interface ClarifyAssumedChipProps {
  /** The request id the answer rides back on. */
  requestId: string
  /** The server-stamped DATA quantity control (the wire type's quantity arm). */
  control: Extract<NonNullable<AiClarificationRequest['clarifyControl']>, { kind: 'quantity' }>
  /** The card's per-slot sink: `record(request, answer)`. */
  onAnswer: (answer: AiClarificationAnswer) => void
  /** Grouped cards stage edits until the shared Submit answers action. */
  onDraft?: (answer?: AiClarificationAnswer) => void
  shorthand?: string
  location?: {actionIndex?:number;argument?:string}
  fieldLabel?: string
  /** Disabled while the turn is busy (the card's `disabled`). */
  disabled?: boolean
}

export function ClarifyAssumedChip({
  requestId,
  control,
  onAnswer,
  onDraft,
  fieldLabel,shorthand,location,
  disabled,
}: ClarifyAssumedChipProps) {
  // A planned calculation starts blank until the scientist supplies or chooses a quantity.
  const [text, setText] = useState(control.calculation || control.value == null ? '' : String(control.value))

  const asAnswer = (raw: string): AiClarificationAnswer | undefined => {
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed <= 0) return
    return {
      requestId,
      label: `${parsed} ${control.unit}`,
      value: String(parsed),
      ref: { kind: 'quantity', value: parsed, unit: control.unit },
    }
  }
  const answer = asAnswer(text)
  const [edited, setEdited] = useState(false)

  const field = (
      <div className="clarify-assumed-chip" data-testid="clarify-assumed-chip">
        <span className="clarify-assumed-chip__label">{control.label}</span>
        <input
          className="clarify-assumed-chip__value"
          data-testid="clarify-assumed-value"
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setEdited(true)
            onDraft?.(asAnswer(e.target.value))
          }}
          disabled={disabled}
          aria-label={
            fieldLabel ??
            (control.calculation
              ? control.label
              : `${control.label} (assumed ${control.value} ${control.unit})`)
          }
        />
        <span className="clarify-assumed-chip__unit">{control.unit}</span>
        {(!onDraft || !edited) && (
          <>
            {!control.calculation && (
              <span className="clarify-assumed-chip__badge" data-testid="clarify-assumed-badge">
                (assumed)
              </span>
            )}
            <button
              type="button"
              className="clarify-assumed-chip__approve"
              data-testid="clarify-assumed-approve"
              disabled={disabled || !answer}
              onClick={() => {
                if (!answer) return
                setEdited(true)
                onAnswer(answer)
              }}
              title={control.source}
              data-source={control.source}
            >
              Use{' '}
              {answer?.label ?? (control.calculation ? control.label : `${control.value} ${control.unit}`)}
            </button>
          </>
        )}
      </div>
  )
  return (
    <>
      {control.calculation && <div className="plan-quantity">
        <strong>{control.label}</strong>
        <p>Planning · No measurement needed now.</p>
      </div>}
      {!disabled && control.calculation && (
        <FormulaPanel
          {...control.calculation}
          planning
          eventPlan={shorthand && location?.argument && location.actionIndex!==undefined ? {
            shorthand:shorthand.trim(),argument:location.argument,actionIndex:location.actionIndex,unit:control.unit
          }:undefined}
          unit={control.unit}
          onUse={(value, id) => {
            const calculated = asAnswer(String(value))
            if (!calculated) return
            setText(String(value))
            setEdited(true)
            onAnswer({ ...calculated, label: calculated.label + ' from ' + id })
          }}
        />
      )}
      {control.calculation ? <details className="plan-fixed">
        <summary>{edited && answer ? answer.label : 'Enter fixed ' + control.label}</summary>
        {field}
      </details> : field}
    </>
  )
}
