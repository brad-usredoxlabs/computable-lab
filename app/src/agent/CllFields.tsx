import type { AiClarificationAnswer, AiClarificationRequest, CllDesign } from '../types/ai'
import { CllDecisionInput } from './CllDecisionInput'
import './CllFields.css'

export function CllFields({
  form,
  requests,
  disabled,
  record,
}: {
  form: NonNullable<CllDesign['form']>
  requests: AiClarificationRequest[]
  disabled: boolean
  record: (request: AiClarificationRequest, answer?: AiClarificationAnswer) => void
}) {
  // Group for display only. The parent retains the original submission order and IDs.
  return (
    <div className="cll-fields">
      <strong>{form.title}</strong>
      {form.details.length > 0 && <p>{form.details.join(' · ')}</p>}
      {([undefined, 'cells', 'requirements'] as const).map((group) => {
        const rows = requests.filter((request) => request.cllDecision?.group === group)
        if (!rows.length) return null
        return (
          <fieldset key={group ?? 'parameters'}>
            <legend>
              {group === 'cells' ? 'Cell requirements' : group ? 'Other requirements' : 'Parameters'}
            </legend>
            {rows.map((request) => {
              const decision = request.cllDecision!
              const label = decision.label ?? request.prompt
              return (
                <section
                  key={request.id}
                  data-testid="chat-clarification-slot"
                  data-request-id={request.id}
                  className={decision.label ? 'cll-fields__row' : 'cll-fields__question'}
                >
                  <span>{label}</span>
                  <div>
                    <CllDecisionInput
                      decision={decision}
                      disabled={disabled}
                      label={label}
                      onChange={(value) =>
                        record(request, value ? { requestId: request.id, value, label: value } : undefined)
                      }
                    />
                    {decision.label && decision.error && <div role="alert">{decision.error}</div>}
                  </div>
                </section>
              )
            })}
          </fieldset>
        )
      })}
    </div>
  )
}
