/**
 * ExecutionContext — server-authoritative run start.
 *
 * startExecution must await POST /api/runs/:runId/start and only dispatch
 * the local 'start' action when the server accepts the transition. On 4xx
 * the state must NOT transition and a human-readable error (with the server
 * error code and any precondition findings) must be stored in context state.
 */
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ExecutionProvider, useExecution } from './ExecutionContext'

/** Minimal Response stand-in for the mocked global fetch. */
function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

/** Host component: exposes startExecution via a button and renders state. */
function Host() {
  return (
    <ExecutionProvider>
      <HostInner />
    </ExecutionProvider>
  )
}

function HostInner() {
  const { state, startExecution } = useExecution()
  return (
    <div>
      <button
        onClick={() => {
          void startExecution(
            { executionName: 'Run 1', operatorName: 'Ada' },
            'run-42',
            'graph-1',
          )
        }}
      >
        start
      </button>
      <span data-testid="status">{state.isActive ? 'executing' : 'idle'}</span>
      <span data-testid="error">{state.executionError ?? ''}</span>
    </div>
  )
}

const METADATA_BODY = { executedBy: 'Ada' }

describe('ExecutionContext startExecution (server-authoritative)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('transitions to executing and POSTs the expected URL/body on 200', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { success: true, run: { id: 'run-42' } }))
    render(<Host />)

    fireEvent.click(screen.getByRole('button', { name: 'start' }))

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('executing'))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/runs/run-42/start')
    expect(init.method).toBe('POST')
    const sent = JSON.parse(init.body as string)
    expect(sent).toMatchObject(METADATA_BODY)
    expect(typeof sent.startedAt).toBe('string')
    expect(screen.getByTestId('error').textContent).toBe('')
  })

  it('does NOT transition and stores the finding message on 403 CONTROLLED_USE_BLOCKED', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(403, {
        error: 'CONTROLLED_USE_BLOCKED',
        message: 'Run start blocked by controlled-use policy',
        details: {
          findings: [
            { code: 'AUTH_NONE', message: 'Operator has no authorization for this operation' },
          ],
        },
      }),
    )
    render(<Host />)

    fireEvent.click(screen.getByRole('button', { name: 'start' }))

    await waitFor(() =>
      expect(screen.getByTestId('error').textContent).toContain('no authorization'),
    )
    expect(screen.getByTestId('status')).toHaveTextContent('idle')
    expect(screen.getByTestId('error').textContent).toContain('CONTROLLED_USE_BLOCKED')
  })

  it('does NOT transition and surfaces AUTH_EXPIRED on 409 CONFIRMATION_REQUIRED', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(409, {
        error: 'CONFIRMATION_REQUIRED',
        message: 'Confirmation required before starting this run',
        details: {
          confirmationRequired: ['AUTH_EXPIRED'],
          findings: [
            { code: 'AUTH_EXPIRED', message: 'Operator authorization has expired' },
          ],
        },
      }),
    )
    render(<Host />)

    fireEvent.click(screen.getByRole('button', { name: 'start' }))

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('idle'),
    )
    const err = screen.getByTestId('error').textContent ?? ''
    expect(err).toContain('CONFIRMATION_REQUIRED')
    expect(err.includes('AUTH_EXPIRED') || err.includes('expired')).toBe(true)
  })
})
