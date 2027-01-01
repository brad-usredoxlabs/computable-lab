import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { RecordedPlateMeaning } from './RecordedPlateMeaning'

const api = vi.hoisted(() => ({ listMeasurementContexts: vi.fn(), listWellGroups: vi.fn(), getSchema: vi.fn(), listWellRoleAssignments: vi.fn(), createWellRoleAssignment: vi.fn() }))
vi.mock('../../shared/api/client', () => ({ apiClient: api }))
vi.mock('../EventEditorContext', () => ({ useEventEditor: () => ({ state: { placements: [{ placementId: 'pl-1', labwareId: 'PLATE-1' }] }, actions: { setSelection: vi.fn() } }) }))
const schema = parse(readFileSync(join(__dirname, '../../../../schema/lab/well-role-assignment.schema.yaml'), 'utf8'))
const ref = (id: string, type: string) => ({ kind: 'record', id, type })
const group = { kind: 'well-group', id: 'WG-treatment', name: 'Treatment', source_ref: ref('PLATE-1', 'labware'), well_ids: ['A1', 'A2'] }
const ros = { kind: 'measurement-context', id: 'MCTX-ROS', name: 'ROS', source_ref: ref('PLATE-1', 'labware'), readout_def_refs: [{ ...ref('RDEF-ROS', 'readout-definition'), label: 'Far red' }] }
const morphology = { ...ros, id: 'MCTX-MORPH', name: 'Morphology', readout_def_refs: [{ ...ref('RDEF-MORPH', 'readout-definition'), label: 'TRITC' }] }
const assignment = { kind: 'well-role-assignment', id: 'WRA-ros', measurement_context_ref: ref(ros.id, 'measurement-context'), readout_def_ref: ros.readout_def_refs[0],
  well_group_ref: ref(group.id, 'well-group'), subject_refs: [ref('PLATE-1#A1', 'well-selection'), ref('PLATE-1#A2', 'well-selection')],
  role_family: 'control', role_type: 'positive_control', expected_behavior: 'increase', justification: 'Checks ROS response against vehicle.', generated_assertion_ref: ref('ASN-ros', 'assertion') }
const mount = () => render(<RecordedPlateMeaning placementId="pl-1" selectedWells={['A1', 'A2']} drafts={[]} />)
beforeEach(() => {
  const getRandomValues=crypto.getRandomValues.bind(crypto)
  vi.stubGlobal('crypto',{getRandomValues})
  api.listMeasurementContexts.mockResolvedValue({ items: [ros, morphology], versions: { [ros.id]: 'ros-hash', [morphology.id]: 'morph-hash' } })
  api.listWellGroups.mockResolvedValue({ items: [group], versions: { [group.id]: 'group-hash' } })
  api.getSchema.mockResolvedValue({ schema })
  api.listWellRoleAssignments.mockImplementation(async id => ({ items: id === ros.id ? [assignment] : [], versions: { [assignment.id]: 'assignment-hash' } }))
  api.createWellRoleAssignment.mockResolvedValue({ success: true, assignmentId: 'WRA-new', generatedRecordIds: [], wellGroupRef: ref(group.id, 'well-group') })
})
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals() })

describe('recorded meaning on the existing plate surface', () => {
  it('renders recorded role, expectation and justification with no writes on opening', async () => {
    mount()
    expect(await screen.findByText('positive control')).toBeTruthy()
    expect(screen.getByText('Checks ROS response against vehicle.')).toBeTruthy()
    expect(screen.getByText('Treatment: A1, A2')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Declaration and linked evidence' }).getAttribute('href')).toBe('/record/ASN-ros')
    expect(api.createWellRoleAssignment).not.toHaveBeenCalled()
  })

  it('switches readout without copying a role or changing group membership', async () => {
    mount(); await screen.findByText('positive control')
    fireEvent.change(screen.getByLabelText('Readout focus'), { target: { value: 'MCTX-MORPH::RDEF-MORPH' } })
    expect(screen.getByText('No role assigned for this readout.')).toBeTruthy()
    expect(screen.queryByText('positive control')).toBeNull()
    expect(screen.getByText('Treatment: A1, A2')).toBeTruthy()
    expect(api.createWellRoleAssignment).not.toHaveBeenCalled()
  })

  it('saves one explicit designation using the reviewed group/readout hashes and schema-declared family', async () => {
    mount(); await screen.findByText('positive control')
    fireEvent.change(screen.getByLabelText('Readout focus'), { target: { value: 'MCTX-MORPH::RDEF-MORPH' } })
    fireEvent.click(screen.getByRole('button', { name: 'Record meaning' }))
    fireEvent.change(screen.getByLabelText('Intended role'), { target: { value: 'sample' } })
    fireEvent.change(screen.getByLabelText('Why this role?'), { target: { value: 'This is the experimental condition for morphology.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save meaning' }))
    await waitFor(() => expect(api.createWellRoleAssignment).toHaveBeenCalledTimes(1))
    expect(api.createWellRoleAssignment.mock.calls[0][0]).toMatchObject({
      measurementContextRef: ref(morphology.id, 'measurement-context'), subjectRefs: [ref(group.id, 'well-group')],
      roleType: 'sample', roleFamily: 'sample', expectedBehavior: 'none',
      justification: 'This is the experimental condition for morphology.', sourceVersions: { [morphology.id]: 'morph-hash', [group.id]: 'group-hash' },
    })
    expect(api.createWellRoleAssignment.mock.calls[0][0].requestId).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save meaning' })).toBeNull())
  })

  it('cancel creates nothing and a partial-save retry keeps the same request identity', async () => {
    mount(); await screen.findByText('positive control')
    fireEvent.click(screen.getByRole('button', { name: 'Adjust meaning' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(api.createWellRoleAssignment).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Adjust meaning' }))
    api.createWellRoleAssignment.mockRejectedValueOnce(new Error('Retry the same save.'))
    fireEvent.click(screen.getByRole('button', { name: 'Save meaning' }))
    await screen.findByRole('alert')
    const first = api.createWellRoleAssignment.mock.calls[0][0]
    fireEvent.click(screen.getByRole('button', { name: 'Save meaning' }))
    await waitFor(() => expect(api.createWellRoleAssignment).toHaveBeenCalledTimes(2))
    expect(api.createWellRoleAssignment.mock.calls[1][0]).toEqual(first)
    await act(async () => {})
  })

  it('reconstructs the recorded explanation after unmount and remount without chat or draft state', async () => {
    const view = mount(); await screen.findByText('positive control'); view.unmount()
    mount()
    expect(await screen.findByText('Checks ROS response against vehicle.')).toBeTruthy()
    expect(api.createWellRoleAssignment).not.toHaveBeenCalled()
  })

  it('shows a changed membership as requiring review while preserving the original wells', async () => {
    api.listWellRoleAssignments.mockImplementation(async id => ({ items: id === ros.id ? [{ ...assignment,
      source_versions: { [ros.id]: 'ros-hash', [group.id]: 'previous-group-hash' },
    }] : [], versions: {} }))
    mount()
    expect(await screen.findByText(/The group or readout changed since this designation/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Review updated group' })).toBeTruthy()
    expect(screen.getByText('Originally designated wells:')).toBeTruthy()
    expect(api.createWellRoleAssignment).not.toHaveBeenCalled()
  })

  it('reuses legacy assignments by their exact well membership and recorded biological intent', async () => {
    api.listWellRoleAssignments.mockImplementation(async id => ({ items: id === ros.id ? [{ ...assignment,
      well_group_ref: undefined, justification: undefined,
      notes: '[computable-lab/biology-meta]\n{"biologicalIntent":"Legacy recorded intent"}',
    }] : [] }))
    mount()
    expect(await screen.findByText('Legacy recorded intent')).toBeTruthy()
    expect(screen.getByText('Source versions were not recorded for this older designation.')).toBeTruthy()
  })
})
