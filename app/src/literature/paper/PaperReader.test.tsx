import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PaperReader from './PaperReader'

vi.mock('../../event-editor/viewer/pdf/PdfPage', () => ({}))
vi.mock('../../event-editor/viewer/pdf/usePdfDocument', () => ({}))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it.each([200,403])('never selects another edition if the pin is unavailable (%i)', async status => {
  const fetch = vi.fn(async () => Response.json(status === 403 ? { error:'Access revoked' } : {
    id:'PSR-a', versions:[{revisionRef:{id:'latest'}}], selections:[],
  }, {status}))
  vi.stubGlobal('fetch',fetch)
  const onSource = vi.fn()
  render(<MemoryRouter initialEntries={['/library?view=claims&paper=PSR-a&paperVersion=old']}>
    <PaperReader onSource={onSource} />
  </MemoryRouter>)
  expect((await screen.findByRole('alert')).textContent).toContain(status === 403 ? 'Access revoked' : 'edition is unavailable')
  expect(onSource.mock.calls.some(([id]) => !!id)).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Upload PDF')).toBeNull()
})
