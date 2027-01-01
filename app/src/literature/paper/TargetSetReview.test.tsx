import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type {
  Candidate,
  PaperDraftView,
  PublicationSummary,
  PublishedFinding,
} from '../../../../server/src/knowledge/paper/claimTypes'
import TargetSetReview from './TargetSetReview'

vi.mock('../../shared/api/client', () => ({
  request: async (path: string, init?: { body?: string }) => {
    api.calls.push({ path, body: init?.body ? JSON.parse(init.body) : undefined })
    return api.response
  },
}))

const api = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; body: Record<string, unknown> | undefined }>,
  response: { targetSet: { id: 'EBS-RECEIPT-1' } } as unknown,
}))

const pin = (id: string, type = 'claim') => ({
  kind: 'record' as const,
  type,
  id,
  revisionRef: { kind: 'record' as const, type: 'record-revision' as const, id: 'REV-' + id },
  contentHash: 'hash-' + id,
})

const candidate = (id: string, statement: string): Candidate => ({
  id,
  statement,
  sourceStatement: statement,
  qualifiers: [],
  phrase: '',
  objectType: 'defined_quantity',
  gaps: [],
  evidenceIds: ['ev-1'],
  bindings: [],
})

const finding = (candidateId: string): PublishedFinding => ({
  candidateId,
  claim: pin('CLM-' + candidateId),
  assertion: pin('ASN-' + candidateId),
  evidence: pin('EVD-' + candidateId, 'evidence'),
})

const publication: PublicationSummary = {
  id: 'PPR-1',
  operationId: 'op-1',
  draftVersion: 2,
  items: ['cand-mouse', 'cand-human'],
  findings: [finding('cand-mouse'), finding('cand-human')],
}

const snapshot: PaperDraftView = {
  draft: {
    id: 'draft-1',
    version: 3,
    original: '',
    candidates: [
      candidate('cand-mouse', 'Clofibrate increased the MUFA share of liver PS/PI fatty acids.'),
      candidate('cand-human', 'The same lipid shift was proposed for human liver.'),
    ],
    gaps: [],
  },
  roles: {},
  evidence: [
    {
      id: 'ev-1',
      quote: 'The example bars show MUFA abundance.',
      text: { label: 'Caption', page: 2, firstLine: 10, lastLine: 12 },
      figure: { label: 'Figure 2 Liver MUFA', page: 2 },
    },
  ],
  targetSetTicket: {
    review: { draftId: 'draft-1', revision: 3, reviewHash: 'a'.repeat(64) },
    sourceRevision: 'REV-PAPER-1',
    publicationIds: ['PPR-1'],
  },
  publications: [publication],
}

beforeEach(() => {
  api.calls.length = 0
})

function renderReview() {
  return render(
    <TargetSetReview
      snapshot={snapshot}
      publication={publication}
      conversationId="CNV-1"
      taskId="task-1"
      actionId="action-1"
    />,
  )
}

it('shows proposed members, citations, cohort, prevalence meaning and limitations BEFORE Save, and saving nothing on open', async () => {
  renderReview()
  // Proposed members come from the saved findings (label inputs seeded from them).
  const memberLabels = () =>
    (screen.getAllByLabelText('Member label') as HTMLInputElement[]).map((input) => input.value)
  expect(memberLabels()).toEqual([
    'Clofibrate increased the MUFA share of liver PS/PI fatty acids.',
    'The same lipid shift was proposed for human liver.',
  ])
  // Citation/source span from the pinned evidence (one per proposed member).
  expect(screen.getAllByText(/p\. 2, lines 10–12 · Figure 2 Liver MUFA/)).toHaveLength(2)
  // Set-level meaning fields are visible before any Save.
  expect(screen.getByLabelText(/Cohort \/ population/)).toBeTruthy()
  expect(screen.getByLabelText(/Prevalence meaning/)).toBeTruthy()
  expect(screen.getByLabelText(/Limitations/)).toBeTruthy()
  // Opening/navigating performs NO save.
  expect(api.calls).toHaveLength(0)
  // Required fields are missing → Save is blocked with a visible reason.
  const save = screen.getByTestId('save-target-set') as HTMLButtonElement
  expect(save.disabled).toBe(true)
  const missing = screen.getByTestId('target-set-missing')
  expect(missing.textContent).toMatch(/Cohort/)
  expect(missing.textContent).toMatch(/Prevalence meaning/)
})

it('lets the scientist remove a member and view its pinned evidence without saving', async () => {
  renderReview()
  expect(screen.getAllByRole('article', { name: /^Member / })).toHaveLength(2)
  // Remove one member: it drops out of the proposed list.
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove member' })[0]!)
  expect(screen.getAllByRole('article', { name: /^Member / })).toHaveLength(1)
  expect((screen.getAllByLabelText('Member label') as HTMLInputElement[])[0]!.value).toBe(
    'The same lipid shift was proposed for human liver.',
  )
  // View evidence: the pinned quote and record/revision refs appear.
  fireEvent.click(screen.getByRole('button', { name: 'View evidence' }))
  expect(screen.getByText('The example bars show MUFA abundance.')).toBeTruthy()
  expect(screen.getByText(/EVD-cand-human @ REV-EVD-cand-human/)).toBeTruthy()
  // Neither action saved anything.
  expect(api.calls).toHaveLength(0)
})

it('dispatches exactly one native save-target-set POST with the reviewed body, then shows the receipt', async () => {
  renderReview()
  // Declare the taxon identities (scientist-declared CURIEs, never inferred).
  const identityInputs = screen.getAllByLabelText(/Taxon identity/)
  fireEvent.change(identityInputs[0]!, { target: { value: 'NCBI:txid10090' } })
  fireEvent.change(identityInputs[1]!, { target: { value: 'cf:homo-sapiens-target' } })
  // Fill the required set meaning.
  fireEvent.change(screen.getByLabelText(/Cohort \/ population/), {
    target: { value: 'Mouse and human liver phospholipid fractions' },
  })
  fireEvent.change(screen.getByLabelText(/Prevalence meaning/), {
    target: { value: 'proportion of the cohort in which the member was observed' },
  })
  fireEvent.change(screen.getByLabelText(/Limitations/), {
    target: { value: 'Single paper.\nOne measurement context.' },
  })
  expect(api.calls).toHaveLength(0)
  fireEvent.click(screen.getByTestId('save-target-set'))
  await waitFor(() => expect(api.calls).toHaveLength(1))
  const [call] = api.calls
  expect(call.path).toBe('/agent/interactions/CNV-1/save')
  expect(call.body).toMatchObject({
    operation: 'save-target-set',
    taskId: 'task-1',
    actionId: 'action-1',
    review: snapshot.targetSetTicket!.review,
    publicationId: 'PPR-1',
    cohort: 'Mouse and human liver phospholipid fractions',
    prevalence: { meaning: 'proportion of the cohort in which the member was observed' },
    limitations: ['Single paper.', 'One measurement context.'],
    domainProfile: 'taxon',
  })
  expect(call.body!.members).toEqual([
    {
      candidateId: 'cand-mouse',
      identity: { id: 'NCBI:txid10090', label: 'Clofibrate increased the MUFA share of liver PS/PI fatty acids.' },
      sourceSpans: [{ page: 2, firstLine: 10, startColumn: 0, lastLine: 12, label: 'Figure 2 Liver MUFA' }],
    },
    {
      candidateId: 'cand-human',
      identity: { id: 'cf:homo-sapiens-target', label: 'The same lipid shift was proposed for human liver.' },
      sourceSpans: [{ page: 2, firstLine: 10, startColumn: 0, lastLine: 12, label: 'Figure 2 Liver MUFA' }],
    },
  ])
  // The receipt readback links the saved record.
  await waitFor(() => expect(screen.getByTestId('target-set-receipt').textContent).toBe('EBS-RECEIPT-1'))
  expect((screen.getByTestId('target-set-receipt') as HTMLAnchorElement).getAttribute('href')).toBe(
    '/record/EBS-RECEIPT-1',
  )
})

it('blocks Save while a required field is empty and says why', async () => {
  renderReview()
  fireEvent.change(screen.getByLabelText(/Cohort \/ population/), { target: { value: 'Cohort only' } })
  // Prevalence meaning still missing.
  const save = screen.getByTestId('save-target-set') as HTMLButtonElement
  expect(save.disabled).toBe(true)
  expect(screen.getByTestId('target-set-missing').textContent).toMatch(/Prevalence meaning is required/)
  fireEvent.click(save)
  expect(api.calls).toHaveLength(0)
})