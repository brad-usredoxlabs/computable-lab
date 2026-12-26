import { ClarifyAssumedChip } from '../agent/ClarifyAssumedChip';
import { expect, it, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, waitFor, cleanup } from '@testing-library/react';
import { FormulaPanel, worksheet } from './FormulaPanel';
import { request } from '../shared/api/client';
vi.mock('../shared/api/client', () => ({
  request: vi.fn(),
  apiClient: { getRunWorkspace: async () => ({ measurements: [] }) },
}));
vi.mock('../shared/api/base', () => ({ getCurrentUserId: () => 'USR-1' }));
vi.mock('../shared/identity/CurrentUserProvider', () => ({ useOptionalCurrentUser: () => null }));
afterEach(cleanup);
const fields = {
  name: 'Distance',
  inputs: 'speed m/s 2\ntime s 3',
  steps: 'distance = speed * time',
  unit: 'm',
  expected: '6',
  assumptions: '',
  citations: '',
};
it('builds declarative operations and rejects executable syntax', () => {
  expect(worksheet(fields).steps).toEqual([{ op: 'multiply', lhs: 'speed', rhs: 'time', into: 'distance' }]);
  expect(() => worksheet({ ...fields, steps: 'distance = eval(time)' })).toThrow();
});
it('submits pending inputs and the pinned step separately from numeric values', async () => {
  const step = { stepId: 's', protocolId: 'p', revisionId: 'r' };
  const formula = { ...worksheet(fields), id: 'DM-A', version: 1 };
  vi.mocked(request).mockResolvedValue({ formulas: [formula], calculations: [] });
  render(<FormulaPanel run="RUN-A" step={step} measurements={[]} />);
  fireEvent.click(screen.getByText('Formulas and calculations'));
  const select = await screen.findByLabelText('Saved formula');
  fireEvent.change(select, { target: { value: formula.id } });
  fireEvent.change(screen.getByLabelText('Calculated parameter'), { target: { value: 'length' } });
  fireEvent.change(screen.getByLabelText('speed (m/s)'), { target: { value: '2' } });
  await waitFor(() => expect(screen.getByText('Save calculation')).toBeEnabled());
  fireEvent.click(screen.getByText('Save calculation'));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/knowledge/calculations',
      expect.objectContaining({ body: expect.any(String) }),
    ),
  );
  const call = vi.mocked(request).mock.calls.find(([path]) => path === '/knowledge/calculations')!;
  expect(JSON.parse(String(call[1]?.body))).toEqual({
    run: 'RUN-A',
    target: 'length',
    step,
    formula: 'DM-A',
    inputs: { speed: { kind: 'literal', unit: 'm/s', value: 2 }, time: { kind: 'parameter', label: 'time' } },
  });
});
it('leaves the slot unanswered and accepts only a selected compatible result', async () => {
  const step = { stepId: 's', protocolId: 'p', revisionId: 'r' };
  const calculation = { run: 'RUN-A', step, target: 'length' };
  const control = {
    kind: 'quantity' as const,
    label: 'length',
    unit: 'm',
    value: 100,
    question: '?',
    source: 'policy',
    calculation,
  };
  const onAnswer = vi.fn();
  const row = {
    id: 'CALC-A',
    step,
    target: 'length',
    model: { id: 'DM-A' },
    result: { value: 6.12345, unit: 'm' },
  };
  vi.mocked(request).mockResolvedValue({
    formulas: [],
    converted: { 'CALC-A': 6.12345, 'CALC-C': 6 },
    calculations: [
      row,
      { ...row, id: 'CALC-B', result: { value: 7, unit: 's' } },
      { ...row, id: 'CALC-C', target: 'width' },
    ],
  });
  render(<ClarifyAssumedChip requestId="req" control={control} onAnswer={onAnswer} />);
  expect(screen.getByLabelText('length')).toHaveValue('');
  fireEvent.click(screen.getByText('Plan or use a calculation'));
  const use = await screen.findByText('Use calculated 6.12 m');
  expect(screen.queryAllByText(/Use calculated/)).toHaveLength(1);
  expect(onAnswer).not.toHaveBeenCalled();
  fireEvent.click(use);
  expect(onAnswer).toHaveBeenCalledWith(
    expect.objectContaining({
      requestId: 'req',
      value: '6.12345',
      ref: { kind: 'quantity', value: 6.12345, unit: 'm' },
    }),
  );
});

it('opens a draft for editing and keeps test values out of live inputs after review', async () => {
  vi.mocked(request).mockReset();
  const draft = {
    ...worksheet(fields),
    steps: [{ op: 'multiply' as const, lhs: 'speed', rhs: 'time', into: 'distance' }],
  };
  const saved = { ...draft, id: 'DM-new', version: 1 };
  vi.mocked(request)
    .mockResolvedValueOnce({ formulas: [], calculations: [] })
    .mockResolvedValueOnce({ id: saved.id })
    .mockResolvedValue({ formulas: [saved], calculations: [] });
  render(<FormulaPanel run="RUN-A" measurements={[]} proposal={{ kind: 'draft', worksheet: draft }} />);
  fireEvent.click(screen.getByText('Review proposed formula'));
  const name = await screen.findByDisplayValue('Distance');
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.change(name, { target: { value: 'Travel distance' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save reviewed formula' }));
  expect(await screen.findByLabelText('speed (m/s)')).toHaveValue(null);
  expect(screen.getByLabelText('time (s)')).toHaveValue(null);
  const body = JSON.parse(String(vi.mocked(request).mock.calls[1]?.[1]?.body));
  expect(body).toEqual({ formula: { ...draft, name: 'Travel distance' } });
});
it('allows standalone prose to draft without publishing', async () => {
  vi.mocked(request).mockReset();
  vi.mocked(request)
    .mockResolvedValueOnce({ formulas: [], calculations: [] })
    .mockResolvedValueOnce({ kind: 'draft', worksheet: worksheet(fields) });
  render(<FormulaPanel run="RUN-A" measurements={[]} />);
  fireEvent.click(screen.getByText('Formulas and calculations'));
  fireEvent.click(await screen.findByText('Draft a formula with AI'));
  fireEvent.change(screen.getByLabelText('What should the formula calculate?'), {
    target: { value: 'Distance from speed and time' },
  });
  fireEvent.click(screen.getByText('Have the AI design the formula for me'));
  expect(await screen.findByDisplayValue('Distance')).toBeInTheDocument();
  expect(vi.mocked(request).mock.calls.map((c) => c[0])).toEqual([
    '/knowledge/formulas/RUN-A',
    '/knowledge/formulas/draft',
  ]);
});

it('designs a formula directly from the pinned quantity card without a description or save', async () => {
  vi.mocked(request).mockReset();
  const step = { stepId: 's', protocolId: 'p', revisionId: 'r' };
  const calculation = { run: 'RUN-A', step, target: 'length' };
  const onAnswer = vi.fn();
  vi.mocked(request)
    .mockResolvedValueOnce({ kind: 'draft', worksheet: worksheet(fields) })
    .mockResolvedValue({ formulas: [], calculations: [] });
  render(
    <ClarifyAssumedChip
      requestId="req"
      control={{
        kind: 'quantity',
        label: 'length',
        unit: 'm',
        value: 100,
        question: '?',
        source: 'policy',
        calculation,
      }}
      onAnswer={onAnswer}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Have the AI design the formula for me' }));
  expect(await screen.findByDisplayValue('Distance')).toBeInTheDocument();
  const calls = vi.mocked(request).mock.calls;
  expect(calls[0][0]).toBe('/knowledge/formulas/draft');
  expect(JSON.parse(String(calls[0][1]?.body))).toEqual({ ...calculation, unit: 'm' });
  expect(calls.filter(([, opts]) => opts?.method === 'POST')).toHaveLength(1);
  expect(onAnswer).not.toHaveBeenCalled();
});

it('shows live formula diagnostics separately from a rejected draft', async () => {
  vi.mocked(request)
    .mockReset()
    .mockImplementation(async (path, options, read) => {
      if (path !== '/knowledge/formulas/draft') return { formulas: [], calculations: [] };
      expect(new Headers(options?.headers).get('x-cl-live-model')).toBe('1');
      const frames = [
        { type: 'thinking', text: 'Checking dimensions' },
        { type: 'done', result: { kind: 'unavailable', reason: 'Incompatible units' } },
      ];
      return read!(
        new Response(frames.map((frame) => 'data: ' + JSON.stringify(frame) + '\n\n').join(''), {
          headers: { 'content-type': 'text/event-stream' },
        }),
      );
    });
  render(
    <FormulaPanel run="RUN-A" measurements={[]} step={{ stepId: 's', protocolId: 'p', revisionId: 'r' }} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Have the AI design the formula for me' }));
  expect(await screen.findByText('Checking dimensions')).toBeInTheDocument();
  expect(await screen.findByText('Incompatible units')).toBeInTheDocument();
});

it('preselects verified sources and submits only their keys for review', async () => {
  const formula = { ...worksheet(fields), id: 'DM-auto', version: 1 };
  vi.mocked(request)
    .mockReset()
    .mockImplementation(async (path) =>
      path.endsWith('/bindings')
        ? {
            choices: [
              { field: 'speed', key: 'a', automatic: true, label: 'Protocol · 2 m/s' },
              { field: 'time', key: 'b', automatic: true, label: 'Await clock', eventId: 'clock' },
            ],
            warnings: [],
          }
        : { formulas: [formula], calculations: [] },
    );
  render(
    <FormulaPanel
      run="RUN-A"
      target="length"
      proposal={{ kind: 'saved', id: formula.id }}
      measurements={[]}
    />,
  );
  fireEvent.click(screen.getByText('Review suggested formula'));
  await waitFor(() =>
    expect(screen.getByLabelText('Source for speed')).toHaveDisplayValue('Protocol · 2 m/s'),
  );
  expect(screen.getByLabelText('Source for time')).toHaveDisplayValue('Await clock');
  expect(screen.getByLabelText('time (s)')).toBeDisabled();
  fireEvent.click(screen.getByText('Save calculation'));
  await waitFor(() =>
    expect(vi.mocked(request).mock.calls.some(([p]) => p === '/knowledge/calculations')).toBe(true),
  );
  const call = vi.mocked(request).mock.calls.find(([p]) => p === '/knowledge/calculations')!;
  expect(JSON.parse(String(call[1]?.body)).inputs).toEqual({
    speed: { kind: 'context', key: 'a' },
    time: { kind: 'context', key: 'b' },
  });
});
it('resumes the planned read with just its own measurement', async () => {
  const formula = { ...worksheet(fields), id: 'DM-auto', version: 1 };
  const pending = {
    id: 'CALC-1',
    model: { id: formula.id },
    target: 'length',
    inputs: {
      speed: { kind: 'literal', value: 2, unit: 'm/s' },
      time: { kind: 'expected', unit: 's', eventId: 'event-1', label: 'Timer' },
    },
  };
  vi.mocked(request)
    .mockReset()
    .mockResolvedValue({ formulas: [formula], calculations: [pending] });
  const measurements = ['event-1', 'event-2'].map((readEventRef) => ({
    recordId: 'MSR-' + readEventRef,
    payload: { readEventRef, data: [{ well: '1', metric: 'time', value: 6, unit: 's' }] },
  }));
  render(<FormulaPanel run="RUN-A" measurements={measurements as never} />);
  fireEvent.click(screen.getByText('Formulas and calculations'));
  fireEvent.click(await screen.findByText('Resolve pending inputs'));
  expect(await screen.findByLabelText('Source for time')).toHaveDisplayValue(/MSR-event-1/);
  expect(screen.queryByText(/MSR-event-2/)).toBeNull();
});
it('opens pending parameters inline even with the same formula selected and saves against the original plan', async () => {
  const formula = { ...worksheet(fields), id: 'DM-param', version: 1 };
  const pending = {
    id: 'CALC-P',
    model: { id: formula.id },
    target: 'length',
    inputs: { speed: { kind: 'parameter', unit: 'm/s' }, time: { kind: 'parameter', unit: 's' } },
  };
  vi.mocked(request)
    .mockReset()
    .mockResolvedValue({ formulas: [formula], calculations: [pending] });
  render(<FormulaPanel run="RUN-A" measurements={[]} />);
  fireEvent.click(screen.getByText('Formulas and calculations'));
  fireEvent.change(await screen.findByLabelText('Saved formula'), { target: { value: formula.id } });
  fireEvent.click(screen.getByText('Resolve pending inputs'));
  expect(screen.getByRole('heading', { name: 'Pending inputs for Distance' })).toHaveFocus();
  const save = screen.getByText('Save updated calculation');
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  expect(await screen.findByText(/before saving/)).toBeVisible();
  expect(request).not.toHaveBeenCalledWith('/knowledge/calculations', expect.anything());
  fireEvent.change(screen.getByLabelText('speed (m/s)'), { target: { value: '3' } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/knowledge/calculations',
      expect.objectContaining({
        body: JSON.stringify({
          run: 'RUN-A',
          formula: formula.id,
          target: 'length',
          previous: pending.id,
          inputs: {
            speed: { kind: 'literal', unit: 'm/s', value: 3 },
            time: { kind: 'parameter', label: 'time' },
          },
        }),
      }),
    ),
  );
});

it('plans without asking for measurements and keeps the saved plan editable', async () => {
  const formula = { ...worksheet(fields), id: 'DM-plan', version: 1 };
  const measurements = [
    { recordId: 'MSR-a', payload: { data: [{ metric: 'speed', value: 8, unit: 'm/s' }] } },
  ];
  const calculations: unknown[] = [];
  vi.mocked(request)
    .mockReset()
    .mockImplementation(async (path, opts) => {
      if (path === '/knowledge/calculations') {
        const body = JSON.parse(String(opts?.body));
        const plan = {
          ...body,
          id: calculations.length ? 'CALC-B' : 'CALC-A',
          model: { id: formula.id },
          status: 'pending',
        };
        calculations.push(plan);
        return plan;
      }
      return { formulas: [formula], calculations };
    });
  render(<FormulaPanel planning run="RUN-A" target="length" measurements={measurements as never} />);
  fireEvent.click(screen.getByText('Formulas and calculations'));
  fireEvent.change(await screen.findByLabelText('Saved formula'), { target: { value: formula.id } });
  await waitFor(() => expect(screen.getByText('Save calculation plan')).toBeEnabled());
  expect(screen.getByLabelText('Source for speed')).toHaveDisplayValue('Supply during execution');
  expect(screen.queryByLabelText('speed (m/s)')).toBeNull();
  expect(screen.queryByLabelText('time (s)')).toBeNull();
  fireEvent.click(screen.getByText('Save calculation plan'));
  fireEvent.click(await screen.findByText('Edit input plan'));
  expect(calculations[0]).toMatchObject({
    inputs: { speed: { kind: 'parameter' }, time: { kind: 'parameter' } },
  });
  expect(screen.queryByText('Resolve pending inputs')).toBeNull();
  fireEvent.change(screen.getByLabelText('Source for time'), { target: { value: 'literal' } });
  fireEvent.change(screen.getByLabelText('time (s)'), { target: { value: '3' } });
  await waitFor(() => expect(screen.getByText('Update input plan')).toBeEnabled());
  fireEvent.click(screen.getByText('Update input plan'));
  await waitFor(() =>
    expect(calculations[1]).toMatchObject({
      previous: 'CALC-A',
      inputs: { speed: { kind: 'parameter' }, time: { kind: 'literal', value: 3 } },
    }),
  );
});
it('links an existing pending calculation to its original action without inventing a measurement', async () => {
  const step = { stepId: 's', protocolId: 'p', revisionId: 'r' };
  const target = 'transfer · 1 · volumeUl';
  const volume = worksheet({
    ...fields,
    name: 'Volume',
    inputs: 'flow uL/s 2\ntime s 3',
    steps: 'volume = flow * time',
    unit: 'uL',
  });
  const formula = { ...volume, id: 'DM-1', version: 1 };
  const pending = {
    id: 'CALC-P',
    step,
    model: { id: formula.id },
    target,
    inputs: { flow: { kind: 'parameter' }, time: { kind: 'parameter' } },
  };
  const shorthand = 'intentId: test\nactions:\n  - action: transfer\n    source: A\n    target: B';
  vi.mocked(request)
    .mockReset()
    .mockResolvedValue({ formulas: [formula], calculations: [pending] });
  const onAnswer = vi.fn();
  render(
    <ClarifyAssumedChip
      requestId="req"
      shorthand={shorthand}
      location={{ argument: 'volumeUl', actionIndex: 0 }}
      control={{
        kind: 'quantity',
        label: 'volume',
        source: 'units',
        unit: 'uL',
        question: '?',
        calculation: { run: 'RUN-A', target, step },
      }}
      onAnswer={onAnswer}
    />,
  );
  fireEvent.click(screen.getByText('Plan or use a calculation'));
  fireEvent.click(await screen.findByText('Edit input plan'));
  await waitFor(() => expect(screen.getByText('Link planned action')).toBeEnabled());
  fireEvent.click(screen.getByText('Link planned action'));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/knowledge/calculations', expect.anything()));
  const call = vi.mocked(request).mock.calls.find(([path]) => path === '/knowledge/calculations')!;
  expect(JSON.parse(String(call[1]?.body))).toMatchObject({
    previous: 'CALC-P',
    target,
    step,
    eventPlan: { shorthand, actionIndex: 0, argument: 'volumeUl', unit: 'uL' },
  });
  expect(onAnswer).not.toHaveBeenCalled();
});

it('shows only matching saved plans and opens a dismissible editor without submitting answers', async () => {
  const step = { stepId: 's', protocolId: 'p', revisionId: 'r' };
  const plan = {
    id: 'C1',
    step,
    model: { id: 'A' },
    target: 'volume',
    inputs: { flow: { kind: 'parameter' } },
  };
  vi.mocked(request)
    .mockReset()
    .mockResolvedValue({
      formulas: [
        { id: 'A', name: 'Flow model' },
        { id: 'B', name: 'Other step' },
      ],
      calculations: [plan, { ...plan, id: 'C2', model: { id: 'B' }, step: { ...step, stepId: 'other' } }],
    });
  const onUse = vi.fn();
  render(
    <FormulaPanel
      planning
      run="RUN-A"
      step={step}
      target="volume"
      unit="uL"
      onUse={onUse}
      eventPlan={{ actionIndex: 0, argument: 'volumeUl', unit: 'uL', shorthand: 'intentId: example' }}
    />,
  );
  expect(await screen.findByText('Flow model')).toBeVisible();
  expect(screen.queryByText('Other step')).toBeNull();
  fireEvent.click(screen.getByText('Plan or use a calculation'));
  expect(screen.getByRole('dialog')).toBeVisible();
  fireEvent.click(screen.getByText('Close'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onUse).not.toHaveBeenCalled();
});
