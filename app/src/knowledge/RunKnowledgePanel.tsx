import { v4 as uuidv4 } from 'uuid'
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { request, type RunWorkspaceResponse } from '../shared/api/client';
import {
  Field,
  KnowledgePanel,
  KnowledgeDisclosure,
  Select,
  post,
  useOperation,
  values,
  type Choice,
  type Pin,
} from './KnowledgePanel';

interface Prediction extends Pin {
  run: Pin;
  mechanism: Pin;
  assertion: Pin;
  edgeId?: string;
  readout: string;
  expected: string;
  threshold: number;
  frozenAt: string;
}
interface Evidence extends Pin {
  assessment: string;
  predictionAssessment: { prediction: Pin; observation: Pin; reason: string; reviewedAt: string };
}
interface History {
  predictions: Prediction[];
  assessments: Evidence[];
}
type Measures = RunWorkspaceResponse['measurements'];
const link = (p: Pin, title?: string) => <a href={'/record/' + encodeURIComponent(p.id)}>{title ?? p.id}</a>;
function HistoryRows({ history }: { history?: History }) {
  return (
    <>
      {' '}
      {history?.predictions.length === 0 && <p>No frozen predictions.</p>}
      {history?.predictions.map((p) => (
        <article key={p.id}>
          <h4>
            {link(p, p.readout)} · {p.expected} {p.threshold} fold
          </h4>
          <p>
            {link(p.mechanism)} · {p.edgeId ?? 'Whole mechanism'} · {p.frozenAt} ·{' '}
            {link(p.assertion, 'Paper assertion')}
          </p>
          {history.assessments
            .filter((e) => e.predictionAssessment.prediction.id === p.id)
            .map((e) => (
              <p key={e.id}>
                {link(e, e.assessment)} · {e.predictionAssessment.reason} ·{' '}
                {link(e.predictionAssessment.observation, 'Run observation')}
              </p>
            ))}
        </article>
      ))}
    </>
  );
}
function MechanismHistory({ mechanism }: { mechanism: string }) {
  const [history, setHistory] = useState<History>(),
    [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    request<History>('/knowledge/mechanisms/' + encodeURIComponent(mechanism), {
      signal: abort.signal,
      cache: 'no-store',
    })
      .then((data) => {
        if (!abort.signal.aborted) setHistory(data);
      })
      .catch((err) => {
        if (!abort.signal.aborted) setError(err.message);
      });
    return () => abort.abort();
  }, [mechanism]);
  if (error) return <p role="alert">{error}</p>;
  return history ? <HistoryRows history={history} /> : <p role="status">Loading prediction history…</p>;
}
export function MechanismKnowledgePanel({ mechanism }: { mechanism: string }) {
  return (
    <KnowledgeDisclosure title="Predictions evaluating this mechanism">
      <MechanismHistory key={mechanism} mechanism={mechanism} />
    </KnowledgeDisclosure>
  );
}
function RunForms({
  choices,
  run,
  measurements,
}: {
  choices: Choice[];
  run: string;
  measurements: Measures;
}) {
  const [mechanism, setMechanism] = useState(''),
    [scope, setScope] = useState(''),
    [measurement, setMeasurement] = useState(''),
    [unit, setUnit] = useState('comparison');
  const [history, setHistory] = useState<History>(),
    [loadError, setLoadError] = useState(''),
    [version, setVersion] = useState(0),
    [receipt, setReceipt] = useState('');
  const requestKey = useRef({ hash: '', id: '' }),
    { act, busy, error } = useOperation();
  const of = (kind: string) => choices.filter((x) => x.kind === kind);
  const selected = measurements.find((x) => x.recordId === measurement);
  useEffect(() => {
    const abort = new AbortController();
    setHistory(undefined);
    setLoadError('');
    request<History>(
      '/knowledge/runs/' + encodeURIComponent(run) + (scope ? '?mechanism=' + encodeURIComponent(scope) : ''),
      { signal: abort.signal, cache: 'no-store' },
    )
      .then((x) => {
        if (!abort.signal.aborted) setHistory(x);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setLoadError(e.message);
      });
    return () => abort.abort();
  }, [run, scope, version]);
  function freeze(e: FormEvent<HTMLFormElement>) {
    const data = values(e),
      hash = JSON.stringify(data);
    if (requestKey.current.hash !== hash) requestKey.current = { hash, id: uuidv4() };
    void act(async () => {
      setReceipt('');
      const res = await post<Pin>('predictions', {
        ...data,
        run,
        threshold: Number(data.threshold),
        edgeId: data.edgeId || undefined,
        requestId: requestKey.current.id,
      });
      setReceipt('Frozen prediction ' + res.id);
      setVersion((n) => n + 1);
    });
  }
  function review(e: FormEvent<HTMLFormElement>) {
    const { prediction, measurement, ...d } = values(e);
    void act(async () => {
      setReceipt('');
      const details = selected?.payload.comparisonResult
        ? undefined
        : { ...d, row: Number(d.row), measuredAt: new Date(d.measuredAt!).toISOString() };
      const res = await post<{ observation: Pin; evidence?: Pin }>('results', {
        run,
        measurement,
        prediction: prediction || undefined,
        details,
      });
      setReceipt(
        'Saved observation ' + res.observation.id + (res.evidence ? ' · Evidence ' + res.evidence.id : ''),
      );
      setVersion((n) => n + 1);
    });
  }
  return (
    <fieldset disabled={busy}>
      <form onSubmit={freeze}>
        <h3>Freeze a prediction</h3>
        <Select name="mechanism" label="Mechanism" items={of('mechanism-model')} onChange={setMechanism} />
        <label>
          Prediction target
          <select name="edgeId" key={mechanism}>
            <option value="">Whole mechanism</option>
            {choices
              .find((x) => x.id === mechanism)
              ?.edges?.map((edge) => (
                <option key={edge}>{edge}</option>
              ))}
          </select>
        </label>
        <Select name="assertion" label="Paper assertion" items={of('assertion')} />
        <Select name="observation" label="Supporting observation" items={of('paper-observation')} />
        <Field name="readout" label="Measurement metric" />
        <Field name="intervention" label="Intervention group description" />
        <Field name="comparator" label="Comparator group description" />
        <Field name="timepoint" label="Timepoint" />
        <Field name="specimen" label="Specimen" />
        <label>
          Expected fold change
          <select name="expected">
            <option value="above">Above</option>
            <option value="below">Below</option>
            <option value="equal">Equal to</option>
          </select>
        </label>
        <Field name="threshold" label="Fold threshold" type="number" initial="1" />
        <button>Freeze prediction</button>
      </form>
      <form onSubmit={review}>
        <h3>Review a run result</h3>
        <Select
          name="measurement"
          label="Run measurement"
          items={measurements.map((x) => ({
            id: x.recordId,
            kind: 'measurement',
            label: x.payload.title ?? x.recordId,
          }))}
          onChange={setMeasurement}
        />
        <Select
          name="prediction"
          label="Evaluate prediction"
          optional
          items={(history?.predictions ?? [])
            .filter((p) => p.run.id === run)
            .map((p) => ({
              id: p.id,
              kind: 'run-prediction',
              label: p.readout + ' · ' + (p.edgeId ?? 'whole mechanism'),
            }))}
        />
        {selected &&
          (selected.payload.comparisonResult ? (
            <p>Uses the comparison metadata saved with this measurement.</p>
          ) : (
            <>
              <label>
                Measurement row
                <select name="row" required defaultValue="" key={measurement}>
                  <option value="">Choose…</option>
                  {selected.payload.data?.map((row, i) => (
                    <option key={i} value={i}>
                      {row.well} · {row.metric} · {row.value} {row.unit}
                    </option>
                  ))}
                </select>
              </label>
              <Select name="definition" label="Measurement definition" items={of('measurement-definition')} />
              <Select name="experiment" label="Source experiment" items={of('source-experiment')} />
              <label>
                Experimental unit
                <select name="rowUnit" value={unit} onChange={(e) => setUnit(e.target.value)}>
                  <option value="comparison">Group comparison</option>
                  <option value="biological-unit">Individual biological unit</option>
                </select>
              </label>
              {unit === 'biological-unit' && (
                <>
                  <Field name="biologicalUnitId" label="Biological unit ID" />
                  <Field name="biologicalGroup" label="Group containing this unit" />
                </>
              )}
              <Field name="interventionGroup" label="Intervention group ID" />
              <Field name="comparatorGroup" label="Comparator group ID" />
              <Field name="timepoint" label="Observed timepoint" />
              <Field name="specimen" label="Observed specimen" />
              <label>
                Quality control
                <select name="qc" defaultValue="unknown">
                  <option value="unknown">Unknown</option>
                  <option value="passed">Passed</option>
                  <option value="failed">Failed</option>
                </select>
              </label>
              <Field name="measuredAt" label="Acquired at (local time)" type="datetime-local" />
              <Field name="uncertainty" label="Uncertainty" initial="unreported" />
              <Field name="significance" label="Significance" initial="unknown" />
            </>
          ))}
        <button disabled={!selected}>Save reviewed result</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {receipt && <p role="status">{receipt}</p>}
      <section>
        <h3>Prediction history</h3>
        <label>
          Show predictions
          <select value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">This run</option>
            {of('mechanism-model').map((x) => (
              <option key={x.id} value={x.id}>
                {x.label} across runs
              </option>
            ))}
          </select>
        </label>
        {loadError && (
          <p role="alert">
            {loadError} <button onClick={() => setVersion((n) => n + 1)}>Retry</button>
          </p>
        )}
        <HistoryRows history={history} />
      </section>
    </fieldset>
  );
}
export function RunKnowledgePanel({ run, measurements }: { run: string; measurements: Measures }) {
  return (
    <KnowledgePanel title="Predictions and run evidence">
      {(choices) => <RunForms key={run} run={run} choices={choices} measurements={measurements} />}
    </KnowledgePanel>
  );
}
