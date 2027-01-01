import { ScientificMarkdown } from '../shared/ai/ScientificMarkdown'
import { readPipelineSSE } from '../shared/api/aiClient';
import { ModelOutput } from '../shared/ai/liveOutput';
import { useState, useEffect, useRef, type FormEvent } from 'react';
import { apiClient, request, type RunWorkspaceResponse } from '../shared/api/client';
import { useOptionalCurrentUser } from '../shared/identity/CurrentUserProvider';
import { getCurrentUserId } from '../shared/api/base';
import { createPortal } from 'react-dom';
import './FormulaPanel.css';
import { post, values } from './KnowledgePanel';

import { displayResult } from '../../../server/src/compiler/derive/quantityPolicy';

const symbols = { sum: '+', subtract: '-', multiply: '*', divide: '/' };
type Field = { name: string; unit: string };
type Formula = {
  id: string;
  name: string;
  version: number;
  inputs: Field[];
  output: Field;
  steps: { op: keyof typeof symbols; lhs: string; rhs: string; into: string }[];
  examples: { inputs: Record<string, number>; expected: number }[];
  citations: string[];
  assumptions: string[];
  description?: string;
};
export type FormulaProposal =
  | { kind: 'draft'; worksheet: Omit<Formula, 'id' | 'version'> }
  | { kind: 'saved'; id: string }
  | { kind: 'unavailable'; reason: string };
type Step = { protocolId: string; revisionId: string; stepId: string };
type EventPlan = { shorthand: string; argument: string; actionIndex: number; unit: string };
type Calc = {
  eventPlan?: EventPlan;
  step?: Step;
  id: string;
  model: { id: string };
  previous?: { id: string };
  target: string;
  status: string;
  inputs: Record<
    string,
    { kind: string; eventId?: string; label?: string; value?: number; unit: string; source?: { id: string } }
  >;
  result?: { value: number; unit: string };
};
type Data = {
  previews?: Record<string, unknown>;
  converted?: Record<string, number>;
  formulas: Formula[];
  calculations: Calc[];
};
type Props = {
  planning?: boolean;
  eventPlan?: EventPlan;
  run: string;
  measurements?: RunWorkspaceResponse['measurements'];
  step?: Step;
  proposal?: FormulaProposal;
  target?: string;
  unit?: string;
  onUse?: (value: number, id: string) => void;
};
const fieldTitle = (name: string) => name.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
const notation = (f: Pick<Formula, 'steps'>) =>
  f.steps.map((s) => [s.into, '=', s.lhs, symbols[s.op], s.rhs].join(' ')).join('\n');

export function worksheet(v: Record<string, string>) {
  const inputs = lines(v.inputs).map((line) => {
    const [name, unit, n, ...extra] = line.split(/\s+/);
    if (!n || extra.length || !Number.isFinite(Number(n)))
      throw Error('Each input needs a name, unit and example number.');
    return { name, type: 'quantity', unit, n: Number(n) };
  });
  const steps = lines(v.steps).map((line) => {
    const m = /^(\w+)\s*=\s*(\w+)\s*([+*/-])\s*(\w+)$/.exec(line);
    if (!m) throw Error('Use one assignment per line, such as distance = speed * time.');
    return {
      into: m[1],
      lhs: m[2],
      op: Object.keys(symbols).find((k) => symbols[k as keyof typeof symbols] === m[3]),
      rhs: m[4],
    };
  });
  const outputName = steps.at(-1)?.into;
  if (!outputName) throw Error('Enter an operation to define the formula output.');
  return {
    name: v.name,
    inputs: inputs.map(({ name, type, unit }) => ({ name, type, unit })),
    output: { name: outputName, type: 'quantity', unit: v.unit },
    steps,
    examples: [
      { inputs: Object.fromEntries(inputs.map((i) => [i.name, i.n])), expected: Number(v.expected) },
    ],
    citations: lines(v.citations),
    assumptions: lines(v.assumptions),
  };
}

function Editor({
  prior,
  save,
  suggested,
}: {
  suggested?: boolean;
  prior?: Omit<Formula, 'id' | 'version'>;
  save: (e: FormEvent<HTMLFormElement>) => void;
}) {
  const ex = prior?.examples[0];
  return (
    <form onSubmit={save}>
      {suggested && (
        <p>
          Check the assumptions and units before saving. Example values test the arithmetic only. Run inputs
          stay blank.
        </p>
      )}
      <h3>
        {suggested ? 'Review AI formula' : prior ? 'Publish a new version of ' + prior.name : 'New formula'}
      </h3>
      <label>
        Name
        <input name="name" required defaultValue={prior?.name} />
      </label>
      <label>
        Inputs · name, unit, example value
        <textarea
          name="inputs"
          required
          placeholder={'speed m/s 2\ntime s 3'}
          defaultValue={prior?.inputs.map((i) => [i.name, i.unit, ex?.inputs[i.name]].join(' ')).join('\n')}
        />
      </label>
      <label>
        Operations · one per line
        <textarea
          name="steps"
          required
          placeholder="distance = speed * time"
          defaultValue={prior && notation(prior)}
        />
      </label>
      <p>
        Use + - * / with named inputs or earlier results. Use 1 for unitless quantities. The last assignment
        is the output.
      </p>
      <label>
        Output unit
        <input required name="unit" placeholder="m" defaultValue={prior?.output.unit} />
      </label>
      <label>
        Expected example result
        <input
          required
          name="expected"
          type="number"
          step="any"
          placeholder="6"
          defaultValue={ex?.expected}
        />
      </label>
      <label>
        Assumptions
        <textarea name="assumptions" defaultValue={prior?.assumptions.join('\n')} />
      </label>
      <label>
        Source references
        <textarea name="citations" defaultValue={prior?.citations.join('\n')} />
      </label>
      <button>{suggested ? 'Save reviewed formula' : 'Validate and save formula'}</button>
    </form>
  );
}

function useFormulaDraft() {
  const [text, setText] = useState('');
  async function design(body: unknown) {
    setText('');
    return request<FormulaProposal>(
      '/knowledge/formulas/draft',
      {
        method: 'POST',
        body: JSON.stringify(body),
        cache: 'no-store',
        headers: { Accept: 'text/event-stream', 'x-cl-live-model': '1' },
      },
      async (response) => {
        if (response.headers.get('content-type')?.includes('application/json')) return response.json();
        for await (const event of readPipelineSSE(response)) {
          if (event.type === 'thinking') setText((previous) => previous + event.text);
          if (event.type === 'done') return event.result as unknown as FormulaProposal;
          if (event.type === 'error') throw new Error(event.message);
        }
        throw new Error('Formula response interrupted.');
      },
    );
  }
  return {
    design,
    output: (streaming: boolean) => (
      <ModelOutput text={text} snapshot={() => text} streaming={streaming} retention="until next draft" />
    ),
  };
}

type BindingOption = { field: string; label: string; key: string; automatic: boolean; eventId?: string };
type Options = { choices: BindingOption[]; warnings: string[] };

function InputSource({
  planning,
  field,
  old,
  choices,
  measurements,
  calculations,
}: {
  planning: boolean;
  field: Field;
  old: Calc['inputs'][string] | undefined;
  choices: BindingOption[];
  measurements: RunWorkspaceResponse['measurements'];
  calculations: Calc[];
}) {
  const [selection, choose] = useState<string>();
  const [typed, type] = useState('');
  const expected = old?.kind === 'expected' ? old.eventId : undefined;
  const options = choices.filter((c) => c.field === field.name);
  const suggested = options.find((c) => c.automatic);
  const rows = measurements.flatMap((m) =>
    expected && m.payload.readEventRef !== expected
      ? []
      : (m.payload.data ?? []).map((row, index) => ({
          ref: JSON.stringify({
            kind: 'measurement',
            id: m.recordId,
            row: index,
            reviewed: {
              value: row.value,
              unit: row.unit,
              well: row.well,
              metric: row.metric,
              eventId: m.payload.readEventRef ?? '',
            },
          }),
          label: [
            m.payload.title ?? m.recordId,
            row.metric,
            row.well,
            displayResult(row.value),
            row.unit,
          ].join(' · '),
          row,
          eventId: m.payload.readEventRef,
        })),
  );
  const matches = rows.filter(
    (m) =>
      m.row.unit === field.unit &&
      (expected ||
        (suggested?.eventId && m.eventId === suggested.eventId) ||
        (!suggested && m.row.metric === field.name)),
  );
  const source =
    selection ??
    (!planning && matches.length === 1
      ? matches[0]!.ref
      : !expected && suggested
        ? JSON.stringify({ kind: 'context', key: suggested.key })
        : '');
  if (old && old.kind !== 'parameter' && !expected)
    return (
      <p>
        {fieldTitle(field.name)} · {old.value !== undefined && displayResult(old.value)} {old.unit} (pinned){' '}
        {old.label}
      </p>
    );
  return (
    <div className="calc-source">
      {expected ? (
        <p>
          {fieldTitle(field.name)} ({field.unit}) · Awaiting {old?.label}
        </p>
      ) : planning && source !== 'literal' ? (
        <span>
          {fieldTitle(field.name)} ({field.unit})
        </span>
      ) : (
        <label>
          {fieldTitle(field.name)} ({field.unit})
          <input
            aria-label={field.name + ' (' + field.unit + ')'}
            name={'value-' + field.name}
            type="number"
            step="any"
            placeholder={planning ? 'Known value' : 'Pending'}
            required={planning}
            value={typed}
            disabled={!!source && source !== 'literal'}
            onChange={(e) => {
              type(e.target.value);
              if (!planning) choose('');
            }}
          />
        </label>
      )}
      <label>
        <span className="calc-source-label">Source for {field.name}</span>
        <select name={'source-' + field.name} value={source} onChange={(e) => choose(e.target.value)}>
          <option value="">
            {planning ? 'Supply during execution' : expected ? 'Keep pending' : 'Typed value or pending'}
          </option>
          {planning && !expected && <option value="literal">Enter a known value</option>}
          {!expected &&
            options.map((c) => (
              <option key={c.key} value={JSON.stringify({ kind: 'context', key: c.key })}>
                {c.label}
              </option>
            ))}
          {rows
            .filter((m) => m.row.unit)
            .map((m) => (
              <option key={m.ref} value={m.ref}>
                {m.label}
              </option>
            ))}
          {!expected &&
            calculations
              .filter((c) => c.result)
              .map((c) => (
                <option key={c.id} value={JSON.stringify({ kind: 'calculation', id: c.id })}>
                  {c.step?.stepId} {c.target} · {c.result && displayResult(c.result.value)} {c.result?.unit}
                </option>
              ))}
        </select>
      </label>
    </div>
  );
}

function matchingCalculations(data: Data | undefined, step?: Step, target?: string) {
  return (data?.calculations ?? []).filter(
    (c) =>
      (!target || c.target === target) &&
      (!step ||
        (c.step?.stepId === step.stepId &&
          c.step.protocolId === step.protocolId &&
          c.step.revisionId === step.revisionId)),
  );
}

function Library({
  eventPlan,
  planning = false,
  run,
  measurements: provided,
  step,
  target,
  unit,
  onUse,
  proposal,
}: Props) {
  const [pending, resume] = useState<Calc>();
  const [loaded, load] = useState<RunWorkspaceResponse['measurements']>([]);
  const measurements = provided ?? loaded;
  useEffect(() => {
    if (provided) return;
    let active = true;
    apiClient
      .getRunWorkspace(run)
      .then((w) => {
        if (active) load(w.measurements ?? []);
      })
      .catch(() => {
        if (active) fail('Run measurements unavailable.');
      });
    return () => {
      active = false;
    };
  }, [provided, run, pending?.id]);
  const [data, set] = useState<Data>(),
    [id, select] = useState(proposal?.kind === 'saved' ? proposal.id : ''),
    [suggestion, suggest] = useState(proposal),
    [drafting, draft] = useState(false),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [reload, refresh] = useState(0);
  const path =
    '/knowledge/formulas/' + encodeURIComponent(run) + (unit ? '?unit=' + encodeURIComponent(unit) : '');
  useEffect(() => {
    const controller = new AbortController();
    request<Data>(path, { signal: controller.signal, cache: 'no-store' })
      .then(set)
      .catch((e) => {
        if (!controller.signal.aborted) fail(String(e));
      });
    return () => controller.abort();
  }, [path, reload]);
  const [notice, notify] = useState('');
  const formula = data?.formulas.find((f) => f.id === id);
  const [options, setOptions] = useState<Options & { scope: string }>();
  const scope = JSON.stringify({ run, formula: id, step: pending?.step ?? step });
  const current = options?.scope === scope ? options : undefined;
  useEffect(() => {
    setOptions(undefined);
    if (!id) return;
    const controller = new AbortController();
    request<Options>('/knowledge/formulas/bindings', {
      method: 'POST',
      body: scope,
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((o) => {
        if (!controller.signal.aborted)
          setOptions({ scope, choices: o.choices ?? [], warnings: o.warnings ?? [] });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setOptions({ scope, choices: [], warnings: ['Run sources unavailable. Review inputs manually.'] });
      });
    return () => controller.abort();
  }, [scope, reload, id]);
  async function save(work: () => Promise<void>) {
    lock(true);
    fail('');
    notify('');
    try {
      await work();
      refresh((n) => n + 1);
      resume(undefined);
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  function publish(e: FormEvent<HTMLFormElement>, prior?: Formula) {
    const v = values(e);
    void save(async () => {
      const pin = await post<{ id: string }>('formulas', { previous: prior?.id, formula: worksheet(v) });
      select(pin.id);
      suggest(undefined);
      notify('Formula saved. Choose inputs below or leave them pending.');
    });
  }
  const customDraft = useFormulaDraft();
  async function ask(e: FormEvent<HTMLFormElement>) {
    const { description } = values(e);
    draft(true);
    fail('');
    notify('');
    try {
      const response = await customDraft.design({ run, description, unit });
      if (response.kind === 'unavailable') {
        fail(response.reason);
        return;
      }
      suggest(response);
      select(response.kind === 'saved' ? response.id : '');
      resume(undefined);
    } catch (error) {
      fail(String(error));
    } finally {
      draft(false);
    }
  }
  function calculate(e: FormEvent<HTMLFormElement>) {
    const v = values(e);
    void save(async () => {
      const inputs = Object.fromEntries(
        formula!.inputs.map((i) => {
          const source = v['source-' + i.name],
            value = v['value-' + i.name]?.trim();
          if (source && source !== 'literal') return [i.name, JSON.parse(source)];
          return [
            i.name,
            value
              ? { kind: 'literal', unit: i.unit, value: Number(value) }
              : { kind: 'parameter', label: i.name },
          ];
        }),
      );
      const link =
        eventPlan && (!pending || (!pending.eventPlan && pending.target === target)) ? eventPlan : undefined;
      if (pending && !link && !Object.values(inputs).some((input) => input.kind !== 'parameter')) {
        throw new Error(
          planning
            ? 'This plan is already saved. Choose Cancel to keep the remaining inputs for execution.'
            : 'Enter a value or select a source before saving. If you are waiting for a measurement, you can cancel and return later.',
        );
      }
      const saved = await post<Calc>('calculations', {
        run,
        formula: id,
        target: v.target,
        step: pending?.step ?? step,
        previous: pending?.id,
        eventPlan: link,
        inputs,
      });
      if (planning) select('');
      notify(
        planning && saved.status === 'pending'
          ? link
            ? 'Action linked to the calculation plan. Complete measurements in Results during execution, then review the action. No event was applied.'
            : 'Calculation plan saved. Complete the remaining inputs in Results during execution. No event was applied.'
          : saved.status === 'pending'
            ? 'Calculation saved. Resolve pending inputs here or in Results. No event was applied.'
            : 'Calculation saved.',
      );
    });
  }
  const resolution = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (pending) {
      resolution.current?.focus({ preventScroll: true });
      resolution.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [pending]);
  const relevant = matchingCalculations(data, step, target);
  const inputForm = formula && data && (
    <form key={pending?.id ?? reload} onSubmit={calculate}>
      {pending && (
        <h5 ref={resolution} tabIndex={-1}>
          {planning ? 'Input plan for ' : 'Pending inputs for '}
          {formula.name}
        </h5>
      )}
      {eventPlan && target && (!pending || pending.target === target) ? (
        <input type="hidden" name="target" value={target} />
      ) : (
        <label>
          Calculated parameter
          <input
            required
            name="target"
            readOnly={!!pending || !!target}
            defaultValue={pending?.target ?? target}
          />
        </label>
      )}
      <p>
        {planning
          ? 'Choose sources for known inputs. You can save this plan with all measurements deferred.'
          : pending
            ? 'Enter a value or select a source for each available input. Blank inputs stay pending.'
            : 'Review each source. Leave a value blank to plan it.'}
      </p>
      {pending && error && <div className="sci-error" role="alert"><ScientificMarkdown text={error}/></div>}
      {!current && <p role="status">Checking input sources…</p>}
      {current?.warnings.map((w) => (
        <p key={w} role="alert">
          {w}
        </p>
      ))}
      {formula.inputs.map((i) => (
        <InputSource
          key={i.name}
          planning={planning}
          field={i}
          old={pending?.inputs[i.name]}
          measurements={measurements}
          choices={current?.choices ?? []}
          calculations={data.calculations}
        />
      ))}
      {eventPlan && (!pending || (!pending.eventPlan && pending.target === target)) && (
        <details>
          <summary>Preview planned action</summary>
          <pre>{eventPlan.shorthand}</pre>
          The action stays in the plan until its inputs are available and you review it.
        </details>
      )}
      <button disabled={!current}>
        {planning
          ? pending
            ? eventPlan && !pending.eventPlan && pending.target === target
              ? 'Link planned action'
              : 'Update input plan'
            : 'Save calculation plan'
          : pending
            ? 'Save updated calculation'
            : 'Save calculation'}
      </button>
      {pending && (
        <button
          type="button"
          onClick={() => {
            resume(undefined);
            fail('');
          }}
        >
          Cancel
        </button>
      )}
    </form>
  );
  return (
    <>
      {' '}
      {customDraft.output(drafting)}
      <fieldset disabled={busy || drafting}>
        {planning && !pending && (
          <p>
            <strong>Planning</strong> · No measurement is required now. Saving a calculation leaves the run
            unchanged.
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {!pending && error && <div className="sci-error" role="alert"><ScientificMarkdown text={error}/></div>}
        {data && (
          <>
            {!pending && suggestion?.kind !== 'draft' && relevant.length > 0 && (
              <>
                <h4>Saved calculations</h4>
                {relevant.map((c) => {
                  const converted = data.converted?.[c.id];
                  return (
                    <div className="calc-row" key={c.id}>
                      <strong>{data.formulas.find((f) => f.id === c.model.id)?.name ?? c.model.id}</strong>
                      <details>
                        <summary>Sources and record</summary>
                        <p>
                          {c.step?.stepId} {c.target}
                        </p>
                        {Object.entries(c.inputs ?? {}).map(([name, b]) =>
                          b.label && b.kind !== 'parameter' ? (
                            <span key={name}>
                              {' '}
                              {name} · {b.kind === 'expected' ? 'Awaiting ' : ''}
                              {b.label} {b.value !== undefined && displayResult(b.value)} {b.unit} ·{' '}
                            </span>
                          ) : null,
                        )}
                        <a href={'/record/' + encodeURIComponent(c.id)}>View record</a>
                      </details>
                      <div className="calc-actions">
                        {c.result ? (
                          <>
                            <span className="sci-result" title={String(c.result.value)}>
                              {displayResult(c.result.value)} {c.result.unit}
                            </span>
                            {onUse &&
                              c.target === target &&
                              (!c.eventPlan ||
                                (c.eventPlan.shorthand === eventPlan?.shorthand &&
                                  c.eventPlan.actionIndex === eventPlan.actionIndex &&
                                  c.eventPlan.argument === eventPlan.argument &&
                                  !!data.previews?.[c.id])) &&
                              unit &&
                              converted !== undefined &&
                              converted > 0 &&
                              Number.isFinite(converted) && (
                                <button type="button" onClick={() => onUse(converted, c.id)}>
                                  Use calculated {displayResult(converted)} {unit}
                                </button>
                              )}
                          </>
                        ) : data.calculations.some((x) => x.previous?.id === c.id) ? (
                          'Earlier plan'
                        ) : !data.formulas.some((f) => f.id === c.model.id) ? (
                          'Saved formula unavailable. Check access to the formula record.'
                        ) : (
                          <>
                            {planning && (
                              <span className="sci-pending">
                                Deferred until execution ·{' '}
                                {Object.entries(c.inputs ?? {})
                                  .filter(([, b]) => b.kind === 'parameter' || b.kind === 'expected')
                                  .map(([name]) => name.replaceAll('_', ' '))
                                  .join(', ')}
                                .{' '}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                notify('');
                                fail('');
                                select(c.model.id);
                                resume(c);
                              }}
                            >
                              {planning ? 'Edit input plan' : 'Resolve pending inputs'}
                            </button>
                          </>
                        )}{' '}
                      </div>
                      {c.eventPlan && (
                        <details>
                          <summary>
                            {data.previews?.[c.id] ? 'Review calculated action' : 'View planned action'} ·{' '}
                            {c.eventPlan.argument}
                          </summary>
                          <pre>
                            {data.previews?.[c.id]
                              ? JSON.stringify(data.previews[c.id], null, 2)
                              : c.eventPlan.shorthand}
                          </pre>
                          <p>Draft only. Review all remaining fields in the event editor before applying.</p>
                        </details>
                      )}
                    </div>
                  );
                })}
              </>
            )}
            {pending && inputForm}
            {!pending && (
              <>
                {suggestion?.kind === 'unavailable' &&
                  !(
                    planning &&
                    data.calculations.some(
                      (c) =>
                        c.target === target &&
                        c.step?.stepId === step?.stepId &&
                        c.step?.protocolId === step?.protocolId &&
                        c.step?.revisionId === step?.revisionId,
                    )
                  ) && <p>{suggestion.reason}</p>}
                {suggestion?.kind === 'saved' && (
                  <p>
                    {formula
                      ? 'Suggested saved formula · ' + formula.name
                      : 'The suggested version is unavailable. Choose a formula or draft one below.'}
                  </p>
                )}
                {suggestion?.kind === 'draft' && (
                  <Editor
                    key={JSON.stringify(suggestion.worksheet)}
                    prior={suggestion.worksheet}
                    suggested
                    save={(e) => publish(e)}
                  />
                )}
                <details>
                  <summary>Draft a formula with AI</summary>
                  <form onSubmit={ask}>
                    <label>
                      What should the formula calculate?
                      <textarea
                        required
                        maxLength={3000}
                        name="description"
                        placeholder="Describe the inputs, their units and how they determine the output."
                      />
                    </label>
                    <button>{drafting ? 'Drafting…' : 'Have the AI design the formula for me'}</button>
                  </form>
                </details>
                <details key={reload}>
                  <summary>Author a formula</summary>
                  <Editor save={publish} />
                </details>
                <label>
                  Saved formula
                  <select
                    value={id}
                    onChange={(e) => {
                      select(e.target.value);
                      resume(undefined);
                    }}
                  >
                    <option value="">Choose a formula…</option>
                    {data.formulas.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} · v{f.version}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {formula && (
              <section key={id}>
                <details>
                  <summary>Equation, assumptions and sources</summary>
                  <pre className="sci-formula">{notation(formula)}</pre>
                  <p>
                    {formula.output.name} ({formula.output.unit}) · {formula.id}
                  </p>
                  {[...formula.assumptions, ...formula.citations].map((s, i) => (
                    <ScientificMarkdown key={i} text={s}/>
                  ))}
                </details>
                <details>
                  <summary>Review or revise formula</summary>
                  <Editor prior={formula} save={(e) => publish(e, formula)} />
                </details>
                {!pending && inputForm}
              </section>
            )}
          </>
        )}
      </fieldset>
    </>
  );
}
export function FormulaPanel(props: Props) {
  const identity = useOptionalCurrentUser()?.currentUserId ?? getCurrentUserId();
  return (
    <FormulaReview
      key={JSON.stringify([
        identity,
        props.planning,
        props.eventPlan,
        props.run,
        props.step,
        props.target,
        props.unit,
        props.proposal,
      ])}
      {...props}
    />
  );
}

function FormulaReview(props: Props) {
  const pinnedDraft = useFormulaDraft();
  const [proposal, setProposal] = useState(props.proposal);
  const [open, toggle] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [summary, summarize] = useState<Data>();
  useEffect(() => {
    if (open || !props.eventPlan) return;
    const controller = new AbortController();
    request<Data>(
      '/knowledge/formulas/' +
        encodeURIComponent(props.run) +
        '?unit=' +
        encodeURIComponent(props.unit ?? ''),
      { signal: controller.signal, cache: 'no-store' },
    )
      .then((data) => {
        if (!controller.signal.aborted) summarize(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) summarize(undefined);
      });
    return () => controller.abort();
  }, [open, props.run, props.unit, !!props.eventPlan]);
  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    if (node.showModal) node.showModal();
    else node.setAttribute('open', '');
    return () => node.close?.();
  }, [open]);
  const [working, setWorking] = useState(false);
  const { run, step, target, unit } = props;
  async function design(show: () => void) {
    if (proposal?.kind !== 'draft') {
      setWorking(true);
      try {
        setProposal(await pinnedDraft.design({ run, step, target, unit }));
      } catch {
        setProposal({
          kind: 'unavailable',
          reason: 'Could not draft from the pinned step. Try again or describe the calculation below.',
        });
      } finally {
        setWorking(false);
      }
    }
    show();
  }
  const saved = matchingCalculations(summary, step, target).filter(
    (c) => !summary?.calculations.some((x) => x.previous?.id === c.id),
  );
  const title =
    proposal?.kind === 'draft'
      ? 'Review proposed formula'
      : proposal?.kind === 'saved'
        ? 'Review suggested formula'
        : props.onUse
          ? 'Plan or use a calculation'
          : 'Formulas and calculations';
  return (
    <>
      {pinnedDraft.output(working)}
      <div className="calc-launch">
        {saved.length > 0 && (
          <div className="calc-summary">
            <strong>
              {saved.length} saved {saved.length === 1 ? 'calculation' : 'calculations'}
            </strong>
            {saved.map((c) => (
              <div key={c.id}>
                {summary?.formulas.find((f) => f.id === c.model.id)?.name ?? c.model.id}
                <small>
                  {c.result
                    ? displayResult(c.result.value) + ' ' + c.result.unit
                    : c.eventPlan
                      ? 'Linked · Inputs deferred'
                      : 'Unlinked · ' +
                        Object.values(c.inputs ?? {}).filter(
                          (b) => b.kind === 'parameter' || b.kind === 'expected',
                        ).length +
                        ' deferred'}
                </small>
              </div>
            ))}
          </div>
        )}
        <button type="button" disabled={working} onClick={() => toggle(true)}>
          {title}
        </button>
        {step && (
          <button
            type="button"
            className="calc-ai"
            aria-label="Have the AI design the formula for me"
            disabled={working}
            onClick={() => void design(() => toggle(true))}
          >
            {working ? 'Designing formula…' : 'Draft with AI'}
          </button>
        )}
      </div>
      {open &&
        createPortal(
          <dialog ref={dialog} className="calc-dialog" aria-label={title} onCancel={() => toggle(false)}>
            <header>
              <div>
                <small>{props.planning ? 'Planning' : 'Results'}</small>
                <h3>{title}</h3>
              </div>
              <button type="button" onClick={() => toggle(false)}>
                Close
              </button>
            </header>
            <div className="knowledge-disclosure">
              <Library
                key={JSON.stringify(proposal)}
                {...props}
                proposal={proposal}
                onUse={
                  props.onUse
                    ? (value, id) => {
                        props.onUse?.(value, id);
                        toggle(false);
                      }
                    : undefined
                }
              />
            </div>
          </dialog>,
          document.querySelector('.cl-app') ?? document.body,
        )}
    </>
  );
}
