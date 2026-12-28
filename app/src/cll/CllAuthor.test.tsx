import { createHash } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CllAuthor } from './CllAuthor';
import { request } from '../shared/api/client';
vi.mock('../shared/api/client', () => ({ request: vi.fn() }));
const api = vi.mocked(request);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
it('requests inference only on explicit submission and excludes draft and form state', async () => {
  render(<CllAuthor />);
  fireEvent.change(screen.getByLabelText('CLL source'), { target: { value: '-- private notes' } });
  fireEvent.click(screen.getByText('AI proposal'));
  fireEvent.change(screen.getByLabelText('Request'), { target: { value: 'new design' } });
  expect(api).not.toHaveBeenCalled();
  api.mockRejectedValueOnce(new Error('Inference unavailable'));
  fireEvent.click(screen.getByText('Request AI draft'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Inference unavailable');
  expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({
    kind: 'model',
    profile: 'offline',
    prompt: 'new design',
  });
  fireEvent.click(screen.getByText('CLL source'));
  expect(screen.getByLabelText('CLL source')).toHaveValue('-- private notes');
});
it('renders installed fields, checks the plan and invalidates the report on edits', async () => {
  vi.stubGlobal('crypto', {});
  api.mockResolvedValueOnce([{ name: 'read', fields: { labware: 'labware' }, required: ['labware'] }]);
  render(<CllAuthor />);
  fireEvent.click(screen.getByText('Design form'));
  await screen.findByRole('option', { name: 'read' });
  fireEvent.change(screen.getByLabelText(/Operation/), { target: { value: 'read' } });
  fireEvent.change(screen.getByLabelText(/labware/), { target: { value: '@assay_plate' } });
  api.mockResolvedValueOnce({
    version: '0.1',
    status: 'ok',
    complete: false,
    authoring: { kind: 'form' },
    document: {
      source: 'DESIGN experiment USING read WITH labware=@assay_plate;',
      profile: 'offline',
      revision: 'r',
      sourceDigest: 'd',
      context: 'c',
    },
    results: [{ revision: 'r', context: 'c', entries: { plan: { ready: true } } }],
    diagnostics: [],
  });
  fireEvent.click(screen.getByText('Inspect plan'));
  await screen.findByText(/Logical plan ready for preview/);
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toMatchObject({
    kind: 'form',
    operation: 'read',
    fields: { labware: '@assay_plate' },
  });
  fireEvent.change(screen.getByLabelText(/labware/), { target: { value: '?other' } });
  await waitFor(() => expect(screen.queryByText('Save report')).toBeNull());
});

it('stages a material insert from the creation catalog without model or save requests', async () => {
  api.mockResolvedValueOnce([
    {
      name: 'material',
      fields: { name: 'text', domain: 'media | other' },
      required: ['name', 'domain'],
      provisional: true,
      returning: ['id', 'name'],
    },
  ]);
  render(<CllAuthor />);
  fireEvent.click(screen.getByText('Insert form'));
  await screen.findByRole('option', { name: 'material' });
  fireEvent.change(screen.getByLabelText(/Record type/), { target: { value: 'material' } });
  fireEvent.change(screen.getByLabelText('name (required)'), { target: { value: '"Example"' } });
  fireEvent.change(screen.getByLabelText('domain (required)'), { target: { value: '"media"' } });
  fireEvent.click(screen.getByLabelText('id'));
  api.mockRejectedValueOnce(new Error('test response'));
  fireEvent.click(screen.getByText('Inspect plan'));
  await screen.findByRole('alert');
  expect(api.mock.calls.map((c) => c[0])).toEqual(['/cll/creation-catalog', '/cll/author']);
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toMatchObject({
    kind: 'insert',
    target: 'material',
    provisional: true,
    fields: { name: '"Example"', domain: '"media"' },
    returning: ['id'],
  });
});

it('requires attestation, then a separate approval of the displayed review', async () => {
  render(<CllAuthor />);
  fireEvent.change(screen.getByLabelText(/Profile/), { target: { value: 'host' } });
  const source = 'INSERT INTO equipment(name) VALUES ("Reader");';
  const sourceDigest = createHash('sha256').update(source).digest('hex');
  const revision = createHash('sha256')
    .update(JSON.stringify(['0.1', sourceDigest, 'c']))
    .digest('hex');
  fireEvent.change(screen.getByLabelText('CLL source'), { target: { value: source } });
  api.mockResolvedValueOnce({
    version: '0.1',
    status: 'ok',
    complete: false,
    authoring: { kind: 'source' },
    document: { source, profile: 'offline', revision, context: 'c', sourceDigest },
    results: [
      {
        revision,
        context: 'c',
        entries: {
          plan: { purpose: 'record-proposal', ready: true, operation: 'INSERT', target: 'equipment', gates: ['physical-attestation'] },
        },
      },
    ],
    diagnostics: [],
  });
  fireEvent.click(screen.getByText('Inspect plan'));
  const prepare = await screen.findByText('Prepare review');
  expect(prepare.hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByLabelText(/I confirm/));
  const review = { draftId: 'DRAFT-1', requestKey: 'key', revision: 1, reviewHash: 'hash' };
  api.mockResolvedValueOnce({
    actor: 'user',
    installation: 'lab',
    review,
    canApprove: true,
    duplicates: [],
    writes: [{ payload: { name: 'Reader' } }],
  });
  fireEvent.click(prepare);
  const approve = await screen.findByText('Approve creation of one record');
  expect(api.mock.calls.map((c) => c[0])).toEqual(['/cll/author', '/cll/review/prepare']);
  api.mockResolvedValueOnce({ status: 'committed' });
  fireEvent.click(approve);
  await screen.findByText('Record committed');
  expect(JSON.parse(String(api.mock.calls[2][1]?.body))).toEqual({ ...review, decision: 'approve' });
});

it('looks up authorized history without preparing a write and clears it on edit', async () => {
  render(<CllAuthor />);
  fireEvent.change(screen.getByLabelText(/Profile/), { target: { value: 'host' } });
  const source = 'SHOW HISTORY OF @"EQP-X";';
  const input = screen.getByLabelText('CLL source');
  fireEvent.change(input, { target: { value: source } });
  api.mockResolvedValueOnce({ revision: 'reader-revision', history: [] });
  fireEvent.click(screen.getByText('Show record history'));
  await screen.findByText(/reader-revision/);
  expect(api.mock.calls.map((c) => c[0])).toEqual(['/cll/review/history']);
  expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({ source });
  fireEvent.change(input, { target: { value: '' } });
  expect(screen.queryByText(/reader-revision/)).toBeNull();
});

it('describes catalog roles without filling in optional values', async () => {
  api.mockResolvedValueOnce([
    {
      name: 'transfer',
      fields: { target: 'labware', volumeUl: 'quantity' },
      required: [],
      parameters: {
        target: { responsibility: 'provision-or-select', dependsOn: ['targetFormat'] },
        volumeUl: { responsibility: 'scientist-decision', unit: 'uL' },
      },
    },
  ]);
  render(<CllAuthor />);
  fireEvent.click(screen.getByText('Design form'));
  await screen.findByRole('option', { name: 'transfer' });
  fireEvent.change(screen.getByLabelText(/Operation/), { target: { value: 'transfer' } });
  expect(screen.getByText('Provision or select · Uses targetFormat')).toBeTruthy();
  expect(screen.getByText('Scientist decision · µL')).toBeTruthy();
  expect(screen.getByPlaceholderText('quantity')).toHaveValue('');
});
