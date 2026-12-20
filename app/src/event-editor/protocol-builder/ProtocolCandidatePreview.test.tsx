import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { AiProtocolCandidateSummary } from '../../types/ai'
import { ProtocolCandidatePreview, type StepOverride } from './ProtocolCandidatePreview'

const step = (over: Partial<{ text: string; notes: string[]; evidence: Array<{ pageNumber?: number }> }> = {}) => ({
  stepNumber: 1,
  title: 'Step one',
  text: over.text ?? 'Incubate',
  ...(over.notes ? { notes: over.notes } : {}),
  ...(over.evidence ? { evidence: over.evidence } : {}),
})

function makeCandidate(heightened?: { steps: ReturnType<typeof step>[] }): AiProtocolCandidateSummary {
  return {
    kind: 'vendor-protocol-candidate',
    title: 'CellROX Assay',
    steps: heightened?.steps ?? [step()],
  } as AiProtocolCandidateSummary
}

function renderPreview(opts: { steps?: ReturnType<typeof step>[]; onGotoPage?: (n: number) => void } = {}) {
  const onToggleStep = vi.fn()
  const onOverrideChange = vi.fn()
  const overrides: StepOverride[] = []
  const utils = render(
    <ProtocolCandidatePreview
      candidate={makeCandidate({ steps: opts.steps ?? [step()] })}
      skippedSteps={new Set()}
      overrides={overrides}
      onToggleStep={onToggleStep}
      onOverrideChange={onOverrideChange}
      onGotoPage={opts.onGotoPage}
    />,
  )
  return { onToggleStep, onOverrideChange, ...utils }
}

describe('ProtocolCandidatePreview', () => {
  it('renders no Volume input when the step text has no volume', () => {
    renderPreview({ steps: [step({ text: 'Incubate for mixing' })] })
    expect(screen.queryByLabelText(/Volume \(µL\)/)).toBeNull()
  })

  it('renders a Volume input when the step text has a volume', () => {
    renderPreview({ steps: [step({ text: 'Add 500 µL of buffer' })] })
    expect(screen.getByLabelText(/Volume \(µL\)/)).toBeInTheDocument()
  })

  it('renders no Temperature input when the step text has no temperature', () => {
    renderPreview({ steps: [step({ text: 'Add 500 µL of buffer' })] })
    expect(screen.queryByLabelText(/Temp \(°C\)/)).toBeNull()
  })

  it('renders a Temperature input when the step text has one', () => {
    renderPreview({ steps: [step({ text: 'Incubate at 37°C' })] })
    expect(screen.getByLabelText(/Temp \(°C\)/)).toBeInTheDocument()
  })

  it('calls onGotoPage when a provenance "Page N" link is clicked', () => {
    const onGotoPage = vi.fn()
    renderPreview({
      steps: [step({ text: 'Add cells', evidence: [{ pageNumber: 5 }] })],
      onGotoPage,
    })
    fireEvent.click(screen.getByRole('button', { name: /Page 5/i }))
    expect(onGotoPage).toHaveBeenCalledWith(5)
  })

  it('renders no provenance link when the step has no evidence', () => {
    renderPreview({ steps: [step({ text: 'Add cells' })] })
    expect(screen.queryByRole('button', { name: /Page \d+/i })).toBeNull()
  })
})