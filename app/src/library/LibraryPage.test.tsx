vi.mock('../event-editor/viewer/pdf/PdfPage', () => ({}))
vi.mock('../event-editor/viewer/pdf/usePdfDocument', () => ({}))
import { it, expect, vi, afterEach } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Shelf } from './LibraryPage'
vi.mock('../agent/HarnessChatPane', () => ({}))
vi.mock('../agent/useSurfaceChat', () => ({}))
vi.mock('../shared/shell', () => ({}))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
it('filters by type, collection and words and links to the exact version', async () => {
  const row = {
    id: 'book',
    title: 'Biology',
    documentType: 'textbook',
    author: 'Doe',
    tags: [],
    family: 'Reference works',
    identifier: 'abc',
    version: 'v1',
    collections: ['group'],
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, opts) =>
      Response.json({
        rows: opts.body.includes('COLLECTIONS')
          ? [{ id: 'group', title: 'Corpus' }]
          : [row, { ...row, id: 'two', title: 'Plants', collections: [] }],
      }),
    ),
  )
  render(
    <MemoryRouter>
      <Shelf />
    </MemoryRouter>,
  )
  expect(await screen.findByText('Plants')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Collection'), { target: { value: 'group' } })
  expect(screen.queryByText('Plants')).toBeNull()
  fireEvent.change(screen.getByLabelText('Search documents'), { target: { value: 'Doe abc' } })
  expect(screen.getByText('Biology').closest('a')?.href).toContain('doc=book&version=v1')
})

import Reader from './Reader'
import { useSearchParams } from 'react-router-dom'
function CurrentReader() {
  const [params] = useSearchParams()
  return <Reader key={params.toString()} />
}
it('opens table details on the pinned page', async () => {
  const part = {
    id: 'p',
    kind: 'table',
    label: 'Table 2',
    number: 1,
    page: 2,
    line: 4,
    method: 'layout',
    caption: 'Table 2. Counts',
  }
  const requests: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, opts) => {
      const q = JSON.parse(opts.body).query
      requests.push(q)
      const rows = q.startsWith('SHOW PARTS')
        ? [part]
        : q.startsWith('DESCRIBE TABLE')
          ? [{ ...part, rows: [['Measured', '12']] }]
          : q.startsWith('DESCRIBE DOCUMENT')
            ? [{ title: 'Study', version: 'v1', documentType: 'book', pageCount: 2, text: 'Source text' }]
            : q.startsWith('SHOW VERSIONS')
              ? [{ version: 'v1' }]
              : []
      return Response.json({ rows })
    }),
  )
  render(
    <MemoryRouter initialEntries={['/library?doc=book&version=v1']}>
      <CurrentReader />
    </MemoryRouter>,
  )
  fireEvent.click(await screen.findByText('Table 2 · 2'))
  expect(await screen.findByText('Measured')).toBeTruthy()
  expect(requests).toContain('DESCRIBE DOCUMENT @"book" VERSION "v1" PAGE 2;')
  expect(requests).toContain('DESCRIBE TABLE @"book" NUMBER 1 VERSION "v1";')
})
it('returns abstract-only papers to Gather by document ID', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url, opts) =>
      Response.json({
        rows: JSON.parse(opts.body).query.startsWith('DESCRIBE DOCUMENT')
          ? [
              {
                id: 'PSR-paper',
                kind: 'paper-source-review',
                title: 'Study',
                status: 'abstract-only',
                documentType: 'paper',
                doi: '10.1234/example',
                text: 'Abstract',
                pageCount: 1,
              },
            ]
          : [],
      }),
    ),
  )
  render(
    <MemoryRouter initialEntries={['/library?doc=PSR-paper']}>
      <CurrentReader />
    </MemoryRouter>,
  )
  const link = await screen.findByRole('link', { name: 'Open in Gather' })
  expect(link.getAttribute('href')).toBe('/gather?doc=PSR-paper&source=10.1234%2Fexample')
})

it.each(['old','new'])('keeps evidence review pinned when the server returns %s', async returned => {
  vi.stubGlobal('fetch', vi.fn(async (_url, opts) => Response.json({
    rows: JSON.parse(opts.body).query.startsWith('DESCRIBE DOCUMENT')
      ? [{ id:'PSR-a', kind:'paper-source-review', title:'Study', documentType:'paper',
          sha256:'sha', version:returned, pageCount:3, text:'Page' }] : [],
  })))
  render(<MemoryRouter initialEntries={['/library?doc=PSR-a&version=old&page=2']}><CurrentReader /></MemoryRouter>)
  if (returned === 'old') {
    expect((await screen.findByText('Select evidence')).closest('a')?.getAttribute('href'))
      .toBe('/library?view=claims&paper=PSR-a&paperVersion=old&page=2')
  } else {
    await screen.findByText('Document or selected version unavailable')
    expect(screen.queryByText('Select evidence')).toBeNull()
  }
})
