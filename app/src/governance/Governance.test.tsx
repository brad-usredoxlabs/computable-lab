import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Access } from './Access'
import { Studio, History } from './Studio'
import { Projects } from './Projects'
import type { Workspace, Item, Change } from '../../../server/src/governance/WorkspaceTypes'
import { request } from '../shared/api/client'
vi.mock('../shared/api/client', () => ({
  request: vi.fn(),
  apiClient: {
    inquiryLinks: async () => ({
      records: [{ id: 'C', kind: 'claim', title: 'Competing evidence' }],
      warnings: [],
      sharedOrigins: [],
      links: [
        { from: 'A', to: 'C', verb: 'supports' },
        { from: 'B', to: 'C', verb: 'contradicts' },
      ],
    }),
  },
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const read = { allowed: true, reason: 'Owner' }
const item: Item = {
  id: 'P',
  name: 'Project A',
  kind: 'study',
  projects: ['P'],
  author: 'A',
  state: '',
  sha: 'hash',
  intendedUse: '',
  read,
  write: read,
  review: read,
  administer: read,
  operate: read,
  locked: false,
  audience: ['PI · required read · Lab'],
  person: '',
  outcome: '',
  due: '',
}
const data: Workspace = {
  user: { id: 'A', name: 'Alex' },
  verified: true,
  admin: true,
  person: '',
  roles: [],
  items: [item],
  bundle: 'POL-NOTEBOOK',
  bundles: [],
  groups: [],
  people: [{ id: 'B', name: 'Blair' }],
  state: { version: 0, changes: [] },
  rules: [],
}
describe('Governance screens', () => {
  it('shows the audience and permissions for a selected record', () => {
    render(
      <MemoryRouter initialEntries={['/my-access?id=P']}>
        <Access data={data} />
      </MemoryRouter>,
    )
    expect(screen.getByText('PI · required read · Lab')).toBeVisible()
    expect(screen.getByText('Manage sharing · Yes')).toBeInTheDocument()
  })
  it('clears a preview before a changed proposal can be submitted', async () => {
    vi.mocked(request).mockResolvedValue({ impact: { records: 3, people: 1, gains: 1, losses: 0 } })
    render(
      <MemoryRouter>
        <Studio data={data} refresh={() => {}} />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText('Recipient'), { target: { value: 'B' } })
    fireEvent.click(screen.getByText('Preview impact'))
    expect(await screen.findByText('Submit for independent review')).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Reason for change'), { target: { value: 'Oversight' } })
    expect(screen.getByText('Submit for independent review')).toBeEnabled()
    fireEvent.change(screen.getByLabelText('Enforcement'), { target: { value: 'default' } })
    expect(screen.queryByText('Submit for independent review')).toBeNull()
  })
  it('does not offer a self approval action', () => {
    const c: Change = {
      actor: 'A',
      reason: 'Review',
      at: '2026-01-01',
      base: 0,
      id: '1',
      rule: { type: 'control', project: '*', purpose: '*', bundle: 'X' },
      impact: { records: 0, people: 0, gains: 0, losses: 0, fingerprint: 'x' },
    }
    render(<History data={{ ...data, state: { version: 0, changes: [c] } }} refresh={() => {}} />)
    expect(screen.queryByText('Approve and publish')).toBeNull()
  })
  it('flags explicit supporting and contradicting links together', async () => {
    render(
      <MemoryRouter>
        <Projects data={data} />
      </MemoryRouter>,
    )
    expect(await screen.findByText(/Mixed evidence/)).toBeVisible()
  })
})
