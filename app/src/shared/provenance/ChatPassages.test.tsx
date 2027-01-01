import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { request } from '../api/client'
import { ChatPassages } from './ChatPassages'
import type { ChatCitation } from '../../../../server/src/retrieval/types'

vi.mock('../api/client', () => ({ request: vi.fn() }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

const ref: ChatCitation = {
  citationId: 'first', usage: 'retrieved-context', excerptHash: 'hash', meaning: 'document', sourceState: 'current',
  locator: {
    kind: 'record-commit', recordId: 'DOC-1', commit: 'abc', repositoryId: 'repo', path: 'docs/ferry.yaml',
    schemaId: 'doc', blobHash: 'blob', fieldPath: '$.pages[6]', textHash: 'hash', adapter: { id: 'pdf', version: '1' },
    anchor: { kind: 'page', pageNumber: 7, quality: 'observed' },
  },
  libraryPassage: { title: 'Ferry.pdf', length: 5 },
}

it('reads just this reply on expansion and counts only matched explicit source links', async () => {
  vi.mocked(request).mockResolvedValueOnce({excerpt:'08:45'}).mockRejectedValueOnce(new Error('Denied'))
  render(<ChatPassages citations={[ref, {...ref, citationId:'second', libraryPassage:{title:'Map.pdf',length:8}}]}
    text="Morning [source:first] [source:first] [source:unknown]" />)
  expect(request).not.toHaveBeenCalled()
  const summary = screen.getByText('Inspect passages (2) · 1 cited')
  fireEvent.click(summary)
  expect(await screen.findByText('08:45')).toBeTruthy()
  expect(screen.getByText(/Source 1 · Ferry.pdf · p. 7/)).toBeTruthy()
  expect(screen.getByText(/Cited in this reply/)).toBeTruthy()
  expect(screen.getByText(/No explicit citation/)).toBeTruthy()
  expect(screen.getByText(/Saved passage unavailable/)).toBeTruthy()
  expect(request).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenCalledWith('/sources/read',expect.objectContaining({
    body:JSON.stringify({locator:ref.locator,length:5})
  }))
  fireEvent.click(summary)
  await waitFor(() => expect(screen.queryByText('08:45')).toBeNull())
})

it('identifies older citations without claiming an exact prompt boundary', async () => {
  const {libraryPassage, ...legacy} = ref
  vi.mocked(request).mockResolvedValue({excerpt:'Older text',sourceState:'historical'})
  render(<ChatPassages citations={[legacy]} text="Ferry.pdf page 7" />)
  fireEvent.click(screen.getByText('Inspect passages (1)'))
  expect(await screen.findByText('Older text')).toBeTruthy()
  expect(screen.getByText(/prompt length unknown · Historical version/)).toBeTruthy()
})
