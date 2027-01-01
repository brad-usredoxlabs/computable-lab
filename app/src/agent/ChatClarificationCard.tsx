import {PendingMaterialReview,journeyLabel,journeyPrompt} from './PendingMaterialReview'
import { TemplateAnswer } from '../collections/LabwareTemplates'
/**
 * ChatClarificationCard — the chat-host analogue of the deck's ClarificationPanel
 * (protocol/ClarificationPanel.tsx:123-241): ONE bordered card per SENTENCE (the
 * message), one slot per FACT (request), one Submit.
 *
 * L2-CLARIFY-CARD-1 (P4). The pre-fix chat host rendered each unresolved fact as
 * its OWN card (ChatLog.tsx renderTypedClarification) with its OWN one-click
 * answer — so a sentence that named TWO unresolved nouns ("Add 100 ul of
 * clofibrate to 1 mM X") fired TWO independent answer turns, TWO answered rows,
 * and no way to answer the sentence as one unit. The deck already solved this
 * (one panel, one <section> per fact, answers ride the request's own identity).
 * This is the chat-host version of that same grouping: it does NOT invent a
 * second model — it mirrors the panel's slot identity (request.slot), prompt-
 * once-per-slot, per-slot picker keyed by request.id (the same single-open,
 * request.id query-reset law), and adds the ONE Submit the panel defers to the
 * host.
 *
 * Never-guess (spec item 8): nothing auto-answers, nothing pre-selects a
 * candidate, and Submit never fires for an unanswered slot.
 *
 * Single-open invariant (spec item 9): the card mounts no picker open; each
 * picker keeps the module single-open store (ClarificationPicker.tsx:50-97)
 * untouched. Grouping N pickers under one card does not regress the uifix2
 * stack-open pin — the pickers are still keyed by request.id, still
 * open-on-request, and the store still holds at most ONE open key.
 */
import { useState } from 'react'
import { JourneyDoorLink } from './JourneyDoorLink'
import type { AiAgentResult, AiClarificationAnswer, AiClarificationRequest } from '../types/ai'
import { clarificationAnswersPrompt } from '../shared/hooks/clarificationAnswerPrompt'
import { ClarificationPicker, requestHasPicker } from '../event-editor/right-pane/ai/ClarificationPicker'
// L2-CLARIFY-TARGET-1 (Change 2 + 4, RE-PIN NOTE S2): the two declared-slot
// answer surfaces — the ASSUMED-VALUE quantity chip and the TARGET-WELL slot.
// They mount as the FIRST arms of the per-slot control ternary (the declared
// kind wins over the generic picker/options/typed fallback) and ride the
// card's existing `record(request, answer)` sink — no new state, no new
// Submit, no change to `allAnswered`.
import { useAgentTask } from './AgentTaskProvider'
import type { ProtocolIdentityRef, ProtocolStepSummary } from '../event-editor/protocol/ProtocolSelectionContext'
import { ClarifyAssumedChip } from './ClarifyAssumedChip'
import { CllFields } from './CllFields'
import { CllDecisionInput } from './CllDecisionInput'
import { ClarifyWellTargetSlot } from './ClarifyWellTargetSlot'
import { labwareCreateHref } from './labwareCreation'
import { journeyDoorHref, journeyDoorSummary, useJourneyDoorSurfaces } from './journeyDoorHref'

export interface ChatClarificationCardProps {
  /** The unresolved facts for ONE sentence (the message), in wire order. */
  requests: AiClarificationRequest[]
  review?: AiAgentResult['requirementsReview']
  /**
   * The turn's identity (message.id + ordered request ids). A NEW fold REPLACES
   * the card (the panel's turnKey staleness argument, ClarificationPanel.tsx:58-64):
   * the picks reset when the turnKey changes, so an answered-then-re-barred
   * sentence never inherits a stale pick from the prior fold.
   */
  turnKey: string
  /**
   * Prompts already shown OUTSIDE this card that the card must not re-print —
   * the render-side dedupe seed (the single-request arm's BGATE-FIX D3 rule,
   * ChatLog.tsx `shownPrompts`). A section prints its prompt only when no
   * earlier section has shown that exact sentence (intra-card dedupe for a
   * shared prompt string).
   *
   * L2-CLARIFY-CARD-1 (advc-c3 D2, fix3): the grouped host passes an EMPTY set
   * — the bubble is NOT a seed source for the card. The card is the
   * deterministic OWNER of every grouped prompt (it prints slot 1, not just
   * slot N), and the host's bubble suppresses a verbatim duplicate instead
   * (ChatLog.tsx `bubbleIsOwnedPrompt`). Passing the first prompt here is what
   * made the card hide slot 1 unconditionally — on a bubble that did not carry
   * that sentence the question was printed ZERO times.
   *
   * READ-ONLY (advc-c1 D1, fix1): the card dedupes against a LOCAL copy
   * seeded from this prop — it NEVER mutates the Set the parent owns.
   * (Mutating it during render is what dropped every per-slot prompt on the
   * mount effect's re-render — the BLOCKER.)
   */
  shownPrompts: Set<string>
  /** CLL collects outstanding answers on the server across turns. */
  designForm?: NonNullable<AiAgentResult['cllDesign']>['form']
  shorthand?: string
  allowPartial?: boolean
  disabled?: boolean
  /**
   * Answer the WHOLE sentence in one turn: the batch answer sentence (the
   * already-exported clarificationAnswersPrompt — the server folds the array in
   * ONE turn with zero model calls), the slot-ordered structured answers, and
   * the requests they answer. Absent -> the Submit button is not offered.
   */
  onClarificationSubmit?: (
    answerText: string,
    answers: AiClarificationAnswer[],
    requests: AiClarificationRequest[],
  ) => void
  /**
   * L2-CLARIFY-TARGET-1 UI-gate fix 1 / D2 (ruling Q2): the host's current
   * well selection as PLAIN WELL-ADDRESS DATA (a sorted `readonly string[]`
   * mapped at the host seam from `EventEditorContext.state.selection`).
   * Threaded to the grouped card's target-well slot. Absent (a non-deck host)
   * -> the slot's context fallback is used.
   */
  selectedWells?: readonly string[]
}

export function ChatClarificationCard(props: ChatClarificationCardProps) {
  // Remount the fields and their answers together when the turn changes.
  return <QuestionGroup key={props.turnKey} {...props} />
}

function QuestionGroup({
  requests: incoming,
  shorthand,
  review,
  turnKey,
  shownPrompts,
  disabled,
  designForm,
  allowPartial = false,
  onClarificationSubmit,
  selectedWells,
}: ChatClarificationCardProps) {
  // The one pick per slot, keyed by the request's OWN identity (the same
  // request.id the picker + the panel use). Never prefilled (never-guess).
  const state = useAgentTask()?.view?.state
  const requests = [...new Map(incoming.map((request) => [request.id, request])).values()]
  const [picks, setPicks] = useState(new Map<string, AiClarificationAnswer>())
  // The DECLARED surface registry (the authority for door routes), loaded only
  // when this card actually renders a journey door. Undefined until loaded: the
  // href builder falls back to the documented material route.
  const surfaceRegistry = useJourneyDoorSurfaces(
    requests.some((request) => request.journey !== undefined && request.journey.doors.length > 0),
  )

  if (requests.length === 0) return null

  // L2-CLARIFY-CARD-1 (advc-c3 D2, fix3): the card OWNS its prompts. It
  // renders EVERY slot's prompt ONCE (an EMPTY seed from the host — the bubble
  // is not a seed source) with intra-card dedupe for a shared prompt string.
  // The bubble side of the "exactly once" invariant lives in ChatLog.tsx
  // (bubbleIsOwnedPrompt: the bubble is omitted when it verbatim carries a
  // prompt the card owns — the live first-ask shape, useAiChat.ts:1543).
  // The pre-fix seed (the identity seed, or message.content) HAD the card hide
  // slot 1 whenever the bubble carried that sentence — and, on a bubble that
  // did not carry it, left the question printed ZERO times (the D2 defect).
  // Owning the print makes it deterministic: same slot set => same prompts,
  // never twice, never zero.
  //
  // READ-ONLY (advc-c1 D1, fix1): the dedupe runs against a LOCAL copy seeded
  // from this prop — the card NEVER mutates the Set the parent owns. (Mutating
  // it during render is what dropped every per-slot prompt on the mount
  // effect's re-render — the BLOCKER.)
  const promptShown = new Set<string>(shownPrompts)

  const record = (request: AiClarificationRequest, answer?: AiClarificationAnswer) => {
    setPicks((prev) => {
      const next = new Map(prev)
      if (answer) next.set(request.id, answer)
      else next.delete(request.id)
      return next
    })
  }

  // CLL can retain a partial set on the task. Other cards require all answers.
  const answered = requests.filter(request => picks.has(request.id))
  const canSubmit = answered.length > 0 && (allowPartial || answered.length === requests.length)
  const submit = () => {
    if (!canSubmit || !onClarificationSubmit || disabled) return
    const answers = answered.map(request => picks.get(request.id)!)
    // The batch sentence is the ALREADY-exported, currently-unused builder
    // (clarificationAnswerPrompt.ts:28-41) — one source, slot-ordered. The wire
    // field is already an array; the server folds the batch in one turn.
    onClarificationSubmit(clarificationAnswersPrompt(answers, requests), answers, requests)
  }

  const plans = requests.flatMap(({clarifyControl: control}) =>
    control?.kind === 'quantity' && control.calculation ? [control.calculation] : [])
  const planning = plans.length > 0
  const plan = plans[0]
  const editor = state?.tasks.find(t => t.taskId === state.activeTaskId)?.context.editorContext as
    {runId?:string; attachedProtocol?:ProtocolIdentityRef & {steps?:ProtocolStepSummary[]}} | undefined
  const protocol = editor?.attachedProtocol
  const pinned = plan && editor?.runId === plan.run && protocol?.recordId === plan.step.protocolId &&
    protocol.revisionRef?.id === plan.step.revisionId && Array.isArray(protocol.steps) &&
    plans.every(p => p.run === plan.run && p.step.protocolId === plan.step.protocolId &&
      p.step.revisionId === plan.step.revisionId && p.step.stepId === plan.step.stepId)
    ? protocol.steps.find(s => s.stepId === plan.step.stepId) : undefined
  return (
    <div className="chat-clarification-card" data-planning={planning} data-testid="chat-clarification-card">
      <p className="chat-clarification-card__title">
        {planning && <span className="plan-badge">Planning{pinned?.ordinal ? " · Step " + pinned.ordinal : ""}</span>} {picks.size} of {requests.length} answered
      </p>
      {pinned?.label && <strong className="plan-heading">{pinned.label}</strong>}
      {designForm && requests.every(request => request.cllDecision) ? (
        <CllFields form={designForm} requests={requests} disabled={!!disabled} record={record} />
      ) : requests.map((request, index) => {
        const location = request.unresolvedFact?.actionLocation
        const step = location?.actionIndex
        const contents =
          step === undefined
            ? []
            : (review?.containers?.flatMap((c) =>
                c.mentions.flatMap((m) => (m.actionIndex === step && m.contents ? [m.contents] : [])),
              ) ?? [])
        const repeated = requests.some((r) => r.id !== request.id && r.prompt === request.prompt)
        const context =
          step !== undefined
            ? ['Action ' + (step + 1), location?.action?.replaceAll('_', ' '), ...new Set(contents)]
                .filter(Boolean)
                .join(' · ')
            : repeated
              ? 'Question ' + (index + 1)
              : ''
        const fieldLabel = [context, request.slot, request.prompt].filter(Boolean).join(' · ')
        const options = request.options ?? []
        const hasPicker = requestHasPicker(request)
        // L2-P1-CREATE-DOOR-1 (unit absdoor): the DECLARED ABSENCE (server/src/
        // ai/clarifications.ts emits `absence` when a binding blocker named a
        // noun this lab's records do not hold and offered NO candidates). It is
        // a branch AHEAD of the picker/options/typed fallback — and ahead of
        // `hasPicker` ON PURPOSE: a labware miss still carries kind 'labware'
        // (menuProvider '/l'), so `hasPicker` is true and the picker's
        // search-then-mint surface would otherwise shadow the named miss with a
        // box that finds nothing (a miss read as "nothing to see").
        // (context §2.7: identity is a record id, never a name — a miss is a
        // named unresolved slot, not an empty option list.)
        const absence = request.absence
        // BGATE-FIX D3 (the single-request arm's rule, ChatLog.tsx
        // shownPrompts) — for the GROUPED card the host passes an EMPTY seed
        // (advc-c3 D2, fix3): the card OWNS its prompts and the dedupe is
        // INTRA-CARD (a shared prompt string prints once, not per slot). The
        // answer controls are never gated. advc-c1 D1 (fix1): the check ADDS
        // to the local `promptShown` copy, never to the prop (a render must
        // not mutate its inputs — see the dedupe comment above).
        const promptAlreadyShown = promptShown.has(request.prompt)
        if (!promptAlreadyShown) promptShown.add(request.prompt)
        // L2-CLARIFY-TARGET-1 (RE-PIN NOTE S2): the DECLARED-slot answer
        // surfaces ride the card's existing `record(request, answer)` sink and
        // sit as the FIRST arms of the per-slot control ternary — a request
        // with a `clarifyControl` (kind 'quantity' / 'wells') uses ITS declared
        // surface, not the generic picker/options/typed fallback. No new
        // state, no new Submit, `allAnswered` unchanged.
        const controlKind = request.clarifyControl?.kind
        const isPlan = request.clarifyControl?.kind === 'quantity' && !!request.clarifyControl.calculation
        const materialMiss = planning && request.kind === 'material' && absence && request.journey?.doors.length && !request.protocolFormulationName
        const sameAction = planning && step !== undefined && requests[index-1]?.unresolvedFact?.actionLocation?.actionIndex === step
        const declaredAnswer = (answer?: AiClarificationAnswer) => record(request, answer)
        return (
          <section
            key={request.id}
            className="chat-clarification-card__slot"
            data-testid="chat-clarification-slot"
            data-request-id={request.id}
          >
            {context && !sameAction && !(pinned && !contents.length && requests.every(r => r.unresolvedFact?.actionLocation?.actionIndex === step)) && <strong className="chat-clarification-card__context">{context}</strong>}
            {request.slot !== undefined ? (
              <span
                className="chat-clarification-card__slot-identity"
                data-testid="chat-clarification-slot-identity"
              >
                {request.slot}
              </span>
            ) : null}
            {materialMiss ? <div className="plan-material"><strong>Material</strong><span>Needs a match</span><p>{absence?.mention}</p></div> : !isPlan && !promptAlreadyShown ? <p className="chat-clarification-card__prompt">{journeyPrompt(request)}</p> : null}
            {/* Exactly ONE answer surface per slot (spec item 2): the DECLARED
                ABSENCE first (CREATE-DOOR-1: the server's named miss + the ONE
                create row to the existing /lab/labware/new surface — an ANCHOR,
                never a write: the card mints nothing and posts nothing on
                click; the door's own accept is the only writer), then the
                DECLARED slot control (TARGET-1: the assumed-value quantity
                chip / the target-well slot, both riding `record`), then the
                picker (the same per-slot picker identity law the panel
                documents), else the numbered options, else the typed
                parameter box. */}
            {(request.journey?.doors.length ?? 0) > 0 || (absence && options.length === 0) ? (
              <div className="chat-clarification-card__absent">
                {request.kind === 'labware' && onClarificationSubmit && <TemplateAnswer request={request}
                  disabled={!!disabled} onPick={declaredAnswer} />}
                {request.kind==='material' && request.journey?.doors.length ? (
                <PendingMaterialReview request={request}/>
              ) : absence && <p className="chat-clarification-card__absent-reason">{absence.reason}</p>}
                {/* L2-NOUN-CREATION-JOURNEY-1 (unit u1journey): an unbound
                    MATERIAL noun is created through the DECLARED journey —
                    ONE door per `journey.doors[]` alternative, read from
                    config/journey/declarations/noun-create.yaml. The card
                    holds no door list: rename an alternative_id in the
                    declaration and this row changes (pinned by the server
                    test). A labware miss (no journey) keeps the single
                    existing create anchor byte-identically. The door is an
                    ANCHOR, never a write: it carries the noun as a CANDIDATE
                    plus the declaration's surface/door/journey/checkpoint in
                    the URL, and the target surface's own governed accept is
                    the only writer. */}
                {request.journey !== undefined && request.journey.doors.length > 0 ? (
                  <ul
                    className="chat-clarification-card__journey-doors"
                    data-testid="chat-clarification-journey-doors"
                  >
                    {request.journey.doors.map((door) => {
                      const summary = journeyDoorSummary(door, request.journey!.candidateLabel)
                      const href = journeyDoorHref(
                        { ...door, candidateLabel: door.candidateLabel || request.journey!.candidateLabel },
                        request.journey!,
                        surfaceRegistry,
                        request.pendingCheckpoint,
                        request.id,
                      )
                      return (
                        <li key={door.id}>
                          <JourneyDoorLink
                            className="chat-clarification-card__journey-door"
                            data-testid={`chat-clarification-door-${door.id}`}
                            data-surface={door.surface}
                            {...(href !== null ? { href } : {})}
                            aria-disabled={href === null ? true : undefined}
                            title={
                              href !== null
                                ? summary
                                : `${summary} (no declared route is available)`
                            }
                          >
                            {materialMiss && door.surface === 'material-acquisition' ? 'Find material' : journeyLabel(request,door)}
                          </JourneyDoorLink>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <JourneyDoorLink
                    className="chat-clarification-card__absent-create"
                    data-testid="chat-clarification-absent-create"
                    href={labwareCreateHref(absence!.mention, turnKey, request.id)}
                  >
                    Create this record
                  </JourneyDoorLink>
                )}
              </div>
            ) : controlKind === 'quantity' && request.clarifyControl ? (
              <ClarifyAssumedChip
                requestId={request.id}
                control={request.clarifyControl}
                shorthand={shorthand} location={request.unresolvedFact?.actionLocation}
                onAnswer={declaredAnswer}
                onDraft={declaredAnswer}
                fieldLabel={fieldLabel}
                disabled={disabled}
              />
            ) : controlKind === 'wells' && request.clarifyControl ? (
              <ClarifyWellTargetSlot
                requestId={request.id}
                onAnswer={declaredAnswer}
                onDraft={declaredAnswer}
                fieldLabel={fieldLabel}
                disabled={disabled}
                selectedWells={selectedWells}
              />
            ) : hasPicker ? (
              <ClarificationPicker
                key={request.id}
                request={request}
                onPick={(answer) => record(request, answer)}
              />
            ) : options.length > 0 ? (
              <ol className="chat-clarification-card__options">
                {options.map((option, optionIndex) => {
                  const answer = {
                    requestId: request.id,
                    optionId: option.id,
                    label: option.label,
                    ...(option.ref !== undefined ? { ref: option.ref } : {}),
                  } satisfies AiClarificationAnswer
                  return (
                    <li key={option.id}>
                      <button
                        type="button"
                        className="chat-clarification-card__option"
                        disabled={disabled}
                        data-testid={`chat-clarification-option-${request.id}`}
                        aria-pressed={picks.get(request.id)?.optionId === option.id}
                        onClick={() => record(request, answer)}
                      >
                        {optionIndex + 1}. {option.label}
                      </button>
                    </li>
                  )
                })}
              </ol>
            ) : request.cllDecision ? (
              <CllDecisionInput
                decision={request.cllDecision}
                label={fieldLabel}
                disabled={!!disabled}
                onChange={value => record(request, value ? {requestId: request.id, value, label: value} : undefined)}
              />
            ) : (
              <input
                type="text"
                aria-label={fieldLabel}
                className="message-log__clarification-search"
                data-testid="parameter-answer-input"
                placeholder="Type your answer…"
                disabled={disabled}
                autoComplete="off"
                onChange={(event) => {
                  const value = event.target.value.trim()
                  record(request, value ? { requestId: request.id, value, label: value } : undefined)
                }}
              />
            )}
          </section>
        )
      })}
      {onClarificationSubmit ? (
        <button
          type="button"
          className="chat-clarification-card__submit"
          data-testid="chat-clarification-submit"
          disabled={disabled || !canSubmit}
          onClick={submit}
        >
          {allowPartial && answered.length < requests.length ? 'Save answers and continue' : 'Submit answers'}
        </button>
      ) : null}
    </div>
  )
}
