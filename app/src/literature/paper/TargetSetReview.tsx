import { useMemo, useState } from 'react'
import { request } from '../../shared/api/client'
import type {
  PaperDraftView,
  PublicationSummary,
} from '../../../../server/src/knowledge/paper/claimTypes'

/**
 * M3 — the scientist's target-set review surface for a SAVED paper
 * publication (Paper Intake). Everything shown here comes from the
 * publication receipt's saved findings and the draft's pinned evidence:
 * proposed members, citations/spans, cohort, prevalence meaning and
 * limitations are reviewed BEFORE the deliberate Save. Taxon identities are
 * DECLARED by the scientist (CURIE text input) — this surface never extracts
 * or infers taxa from free text. Opening or navigating here saves nothing;
 * only "Save target set" dispatches the native save-target-set decision,
 * which is the sole writer of evidence-backed-set records.
 */

interface ProposedMember {
  candidateId: string
  /** Scientist-declared display label, seeded from the saved finding. */
  label: string
  /** Scientist-declared taxon identity (ontology CURIE or lab-punned term). */
  identityId: string
  /** Pinned evidence of the saved finding: quote + source span. */
  evidence: {
    quote: string
    page: number
    firstLine: number
    lastLine: number
    label: string
    recordId: string
    revisionId: string
  }[]
  claimRecordId: string
  claimRevisionId: string
}

/** CURIE shape hint only — the server-side domain profile stays the authority. */
const CURIE_SHAPE = /^[A-Za-z][A-Za-z0-9_.-]*:[A-Za-z0-9._:/-]+$/

export default function TargetSetReview({
  snapshot,
  publication,
  conversationId,
  taskId,
  actionId,
  onSaved,
  onClose,
}: {
  snapshot: PaperDraftView
  publication: PublicationSummary
  conversationId: string
  taskId: string
  actionId: string
  onSaved?: (receiptId: string) => void
  onClose?: () => void
}) {
  const ticket = snapshot.targetSetTicket
  // Proposed members: one per saved finding of this publication, with the
  // finding's pinned evidence quote/span resolved from the draft evidence.
  const proposed = useMemo<ProposedMember[]>(
    () =>
      publication.findings.map((finding) => {
        const candidate = snapshot.draft.candidates.find((c) => c.id === finding.candidateId)
        const evidence = (candidate?.evidenceIds ?? [])
          .map((id) => snapshot.evidence.find((e) => e.id === id))
          .filter((e): e is NonNullable<typeof e> => !!e)
          .map((e) => ({
            quote: e.quote,
            page: e.text.page,
            firstLine: e.text.firstLine,
            lastLine: e.text.lastLine,
            label: e.figure?.label ?? e.text.label,
            recordId: finding.evidence.id,
            revisionId: finding.evidence.revisionRef.id,
          }))
        return {
          candidateId: finding.candidateId,
          label: candidate?.statement ?? finding.candidateId,
          identityId: '',
          evidence,
          claimRecordId: finding.claim.id,
          claimRevisionId: finding.claim.revisionRef.id,
        }
      }),
    [publication, snapshot],
  )
  const [members, setMembers] = useState<ProposedMember[]>(proposed)
  const [removed, setRemoved] = useState<string[]>([])
  const [cohort, setCohort] = useState('')
  const [meaning, setMeaning] = useState('')
  const [basis, setBasis] = useState('')
  const [value, setValue] = useState('')
  const [method, setMethod] = useState('')
  const [limitations, setLimitations] = useState('')
  const [title, setTitle] = useState('')
  const [openEvidence, setOpenEvidence] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receiptId, setReceiptId] = useState('')

  const removeMember = (candidateId: string) => {
    setMembers((current) => current.filter((m) => m.candidateId !== candidateId))
    setRemoved((current) => [...current, candidateId])
  }
  const toggleEvidence = (candidateId: string) =>
    setOpenEvidence((current) =>
      current.includes(candidateId)
        ? current.filter((id) => id !== candidateId)
        : [...current, candidateId],
    )
  const updateMember = (candidateId: string, patch: Partial<ProposedMember>) =>
    setMembers((current) =>
      current.map((m) => (m.candidateId === candidateId ? { ...m, ...patch } : m)),
    )

  const missing: string[] = []
  if (!ticket) missing.push('The reviewed draft carries no target-set review pin — reopen the paper review.')
  if (!members.length) missing.push('Keep at least one reviewed member: every removed member has been dropped.')
  if (members.some((m) => !m.label.trim())) missing.push('Every member needs a reviewed label.')
  if (!cohort.trim()) missing.push('Cohort / population is required.')
  if (!meaning.trim()) missing.push('Prevalence meaning is required — a figure without a meaning is meaningless.')

  async function save() {
    if (busy || !ticket || missing.length) return
    setBusy(true)
    setError('')
    try {
      const result = await request<{ targetSet: { id: string } }>(
        '/agent/interactions/' + encodeURIComponent(conversationId) + '/save',
        {
          method: 'POST',
          body: JSON.stringify({
            operation: 'save-target-set',
            taskId,
            actionId,
            review: ticket.review,
            publicationId: publication.id,
            members: members.map((m) => ({
              candidateId: m.candidateId,
              identity: {
                ...(m.identityId.trim() ? { id: m.identityId.trim() } : {}),
                label: m.label.trim(),
              },
              sourceSpans: m.evidence.map((e) => ({
                page: e.page,
                firstLine: e.firstLine,
                startColumn: 0,
                lastLine: e.lastLine,
                label: e.label,
              })),
            })),
            cohort: cohort.trim(),
            prevalence: {
              meaning: meaning.trim(),
              ...(basis.trim() ? { basis: basis.trim() } : {}),
              ...(value.trim() ? { value: Number(value) } : {}),
            },
            ...(method.trim() ? { method: method.trim() } : {}),
            ...(limitations.trim()
              ? { limitations: limitations.split('\n').map((l) => l.trim()).filter(Boolean) }
              : {}),
            ...(title.trim() ? { title: title.trim() } : {}),
            domainProfile: 'taxon',
          }),
        },
      )
      setReceiptId(result.targetSet.id)
      onSaved?.(result.targetSet.id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="paper-card" aria-label="Target set review" data-testid="target-set-review">
      <h4>Create target set — review before saving</h4>
      <p>
        Proposed members come from the saved findings of this publication. Taxon identities are
        declared by you (ontology CURIE or a lab term such as <code>cf:…</code>) — nothing here is
        inferred from the paper's free text. Saving writes one evidence-backed set with pinned
        claim/evidence references; opening this review saves nothing.
      </p>
      {receiptId ? (
        <p role="status">
          Saved evidence-backed set{' '}
          <a href={'/record/' + encodeURIComponent(receiptId)} data-testid="target-set-receipt">
            {receiptId}
          </a>{' '}
          with {members.length} member{members.length === 1 ? '' : 's'}.{' '}
          <a href={'/record/' + encodeURIComponent(publication.id)}>Publication receipt</a>
        </p>
      ) : (
        <>
          <fieldset>
            <legend>Proposed members</legend>
            {!members.length && (
              <p role="status">
                No members left.{' '}
                {removed.length > 0 && (
                  <button type="button" onClick={() => setMembers(proposed)}>
                    Restore all proposed members
                  </button>
                )}
              </p>
            )}
            {members.map((m) => (
              <article key={m.candidateId} aria-label={'Member ' + m.candidateId}>
                <p>
                  <a href={'/record/' + encodeURIComponent(m.claimRecordId)}>Claim</a> ·{' '}
                  <a href={'/record/' + encodeURIComponent(m.evidence[0]?.recordId ?? '')}>
                    Evidence
                  </a>
                </p>
                <label>
                  Taxon identity (CURIE, optional)
                  <input
                    value={m.identityId}
                    placeholder="NCBI:txid10090 or cf:…"
                    onChange={(e) => updateMember(m.candidateId, { identityId: e.target.value })}
                  />
                </label>
                {m.identityId.trim() && !CURIE_SHAPE.test(m.identityId.trim()) && (
                  <p role="status">
                    Hint: “{m.identityId.trim()}” is not CURIE-shaped (namespace:reference). The
                    server-side taxon domain profile decides acceptance.
                  </p>
                )}
                <label>
                  Member label
                  <input
                    value={m.label}
                    onChange={(e) => updateMember(m.candidateId, { label: e.target.value })}
                  />
                </label>
                <p>{m.evidence.length
                  ? m.evidence
                      .map((e) => `p. ${e.page}, lines ${e.firstLine}–${e.lastLine} · ${e.label}`)
                      .join(' · ')
                  : 'No draft evidence span resolved for this finding; the pinned evidence record is cited.'}
                </p>
                <button type="button" onClick={() => toggleEvidence(m.candidateId)}>
                  {openEvidence.includes(m.candidateId) ? 'Hide evidence' : 'View evidence'}
                </button>{' '}
                <button type="button" onClick={() => removeMember(m.candidateId)}>
                  Remove member
                </button>
                {openEvidence.includes(m.candidateId) && (
                  <div>
                    {m.evidence.map((e, i) => (
                      <div key={i}>
                        <q>{e.quote}</q>{' '}
                        <a href={'/record/' + encodeURIComponent(e.recordId)}>
                          Evidence {e.recordId} @ {e.revisionId}
                        </a>
                      </div>
                    ))}
                    <p>
                      Claim pin: <a href={'/record/' + encodeURIComponent(m.claimRecordId)}>{m.claimRecordId}</a> @{' '}
                      {m.claimRevisionId}
                    </p>
                  </div>
                )}
              </article>
            ))}
          </fieldset>
          <label>
            Cohort / population (required)
            <textarea value={cohort} onChange={(e) => setCohort(e.target.value)} />
          </label>
          <label>
            Prevalence meaning (required)
            <textarea
              value={meaning}
              placeholder="e.g. proportion of the cohort in which the member was observed"
              onChange={(e) => setMeaning(e.target.value)}
            />
          </label>
          <label>
            Prevalence basis (optional)
            <input value={basis} onChange={(e) => setBasis(e.target.value)} />
          </label>
          <label>
            Prevalence value (optional)
            <input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
          </label>
          <label>
            Method (optional)
            <textarea value={method} onChange={(e) => setMethod(e.target.value)} />
          </label>
          <label>
            Limitations (optional, one per line)
            <textarea value={limitations} onChange={(e) => setLimitations(e.target.value)} />
          </label>
          <label>
            Set title (optional)
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          {!!missing.length && (
            <p role="alert" data-testid="target-set-missing">
              {missing.map((m) => (
                <span key={m}>
                  {m}
                  <br />
                </span>
              ))}
            </p>
          )}
          <button
            className="paper-primary"
            data-testid="save-target-set"
            disabled={busy || !!missing.length}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : 'Save target set'}
          </button>
          {onClose && (
            <button type="button" onClick={onClose}>
              Close review
            </button>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </section>
  )
}