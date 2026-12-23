import { useState } from 'react';
import { request } from '../shared/api/client';
import { parseReport, ReportView } from './CllInspector';

type Operation = { name: string; required: string[]; fields: Record<string, string> };
type Fields = Record<string, string>;
type Draft = { report: Awaited<ReturnType<typeof parseReport>>; raw: string };
type Mode = 'source' | 'form' | 'model';
const modes = { source: 'CLL source', form: 'Design form', model: 'AI proposal' };
const supplied = (values: Fields) => Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
function save(text: string, file: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function CllAuthor() {
  const [mode, setMode] = useState<Mode>('source');
  const [profile, setProfile] = useState('offline');
  const [source, setSource] = useState('');
  const [prompt, setPrompt] = useState('');
  const [operations, setOperations] = useState<Operation[]>([]);
  const [operation, setOperation] = useState('');
  const [name, setName] = useState('experiment');
  const [fields, setFields] = useState<Fields>({});
  const [requirements, setRequirements] = useState<Fields[]>([]);
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState('');
  const [choice, setChoice] = useState('');
  const contract = operations.find((o) => o.name === operation);
  const decisions =
    draft?.report.diagnostics.filter((d) => d.code === 'CLL_DECISION' || d.code === 'CLL_PRECONDITION') ?? [];
  const decision = decisions[Number(choice)];
  function clear() {
    setDraft(undefined);
    setError('');
    setChoice('');
    setAnswer('');
  }
  function canReplaceSource() {
    return (
      !source.trim() ||
      window.confirm('Replace the current CLL source in this tab? Save a copy first to keep it.')
    );
  }
  async function change(next: Mode) {
    setMode(next);
    clear();
    if (next === 'form' && !operations.length) {
      setBusy(true);
      try {
        setOperations(await request<Operation[]>('/cll/catalog'));
      } catch {
        setError('Cannot load the installed operation catalog.');
      } finally {
        setBusy(false);
      }
    }
  }
  async function submit(kind: Mode | 'bind') {
    if (kind === 'bind' && mode !== 'source' && !canReplaceSource()) return;
    const input =
      kind === 'source'
        ? { source }
        : kind === 'model'
          ? { prompt }
          : kind === 'form'
            ? { name, operation, fields: supplied(fields), requirements: requirements.map(supplied) }
            : {
                source: draft?.report.source,
                revision: draft?.report.revision,
                objective: decision?.objective,
                slot: decision?.slot,
                value: answer,
              };
    setBusy(true);
    setError('');
    if (kind !== 'bind') clear();
    try {
      const result = await request<unknown>('/cll/author', {
        method: 'POST',
        body: JSON.stringify({ kind, profile, ...input }),
      });
      const raw = JSON.stringify(result);
      const report = await parseReport(raw);
      setDraft({ report, raw });
      if (kind === 'bind') {
        setSource(report.source);
        setMode('source');
      }
      setChoice('');
      setAnswer('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not inspect this draft.');
    } finally {
      setBusy(false);
    }
  }
  async function open(file: File) {
    if (!canReplaceSource()) return;
    setBusy(true);
    clear();
    try {
      if (file.size > 65536) throw Error('Choose a CLL file up to 64 KiB.');
      setSource(new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()));
    } catch {
      setError('Choose a UTF-8 CLL file up to 64 KiB.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="cll-inspector cll-author">
      <header>
        <div>
          <small>COMPUTABLE LAB / DESIGN</small>
          <h1>Author CLL</h1>
        </div>
        <a href="/cll">Inspect a saved report</a>
      </header>
      <p>
        Review a logical plan without running events. The server checks each draft under your selected lab
        identity.
      </p>
      <fieldset disabled={busy}>
        <div className="cll-tools">
          {(Object.keys(modes) as Mode[]).map((key) => (
            <button key={key} aria-pressed={mode === key} onClick={() => void change(key)}>
              {modes[key]}
            </button>
          ))}
          <label>
            Profile{' '}
            <select
              value={profile}
              onChange={(e) => {
                setProfile(e.target.value);
                clear();
              }}
            >
              <option value="offline">Offline catalog</option>
              <option value="fixture">Synthetic fixtures</option>
            </select>
          </label>
        </div>
        <section onChange={clear}>
          {mode === 'source' ? (
            <>
              <label>
                Source file{' '}
                <input
                  type="file"
                  accept=".cll"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void open(file);
                    e.target.value = '';
                  }}
                />
              </label>
              <textarea
                aria-label="CLL source"
                spellCheck={false}
                rows={8}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="DESIGN experiment USING read(labware = ?plate);"
              />
            </>
          ) : mode === 'model' ? (
            <>
              <p>
                Send only this request and the public vocabulary to the configured model. Review the proposed
                source for missing facts or assumptions.
              </p>
              <textarea
                aria-label="Request"
                rows={5}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </>
          ) : (
            <>
              <div className="cll-tools">
                <label>
                  Design name <input value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label>
                  Operation{' '}
                  <select
                    value={operation}
                    onChange={(e) => {
                      setOperation(e.target.value);
                      setFields({});
                    }}
                  >
                    <option value="">Choose an operation</option>
                    {operations.map((o) => (
                      <option key={o.name}>{o.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              {contract && (
                <>
                  <p>
                    Enter CLL expressions. Use @alias for references, "quotes" for text and ?name for
                    decisions. Blank fields are omitted.
                  </p>
                  <div className="cll-fields">
                    {Object.entries(contract.fields).map(([key, type]) => (
                      <label key={key}>
                        {key} {contract.required.includes(key) ? '(required)' : ''}
                        <input
                          placeholder={type}
                          value={fields[key] ?? ''}
                          onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
                        />
                      </label>
                    ))}
                  </div>
                  {requirements.map((req, i) => (
                    <div key={i} className="cll-fields">
                      {['each', 'collection', 'predicate', 'at'].map((key) => (
                        <label key={key}>
                          {key}
                          <input
                            value={req[key] ?? ''}
                            onChange={(e) =>
                              setRequirements(
                                requirements.map((v, j) => (i === j ? { ...v, [key]: e.target.value } : v)),
                              )
                            }
                          />
                        </label>
                      ))}
                      <button
                        onClick={() => {
                          clear();
                          setRequirements(requirements.filter((_, j) => i !== j));
                        }}
                      >
                        Remove requirement
                      </button>
                    </div>
                  ))}
                  <button
                    onClick={() => {
                      clear();
                      setRequirements([...requirements, {}]);
                    }}
                  >
                    + State requirement
                  </button>
                </>
              )}
            </>
          )}
          <button
            className="cll-primary"
            disabled={mode === 'form' ? !operation : !(mode === 'source' ? source : prompt).trim()}
            onClick={() => void submit(mode)}
          >
            {mode === 'model' ? 'Request AI draft' : 'Inspect plan'}
          </button>
        </section>
        {busy && <p role="status">Working…</p>}
        {error && <p role="alert">{error}</p>}
        {draft && (
          <>
            <p>Logical plan only · No events applied</p>
            <div className="cll-tools">
              {mode !== 'source' && (
                <button
                  onClick={() => {
                    if (!canReplaceSource()) return;
                    setSource(draft.report.source);
                    setMode('source');
                  }}
                >
                  Edit as source
                </button>
              )}
              <button onClick={() => save(draft.report.source, 'design.cll')}>Save .cll</button>
              <button onClick={() => save(draft.raw, 'plan.json')}>Save report</button>
            </div>
            {decision && (
              <div className="cll-tools">
                <label>
                  Decision{' '}
                  <select
                    value={choice || '0'}
                    onChange={(e) => {
                      setChoice(e.target.value);
                      setAnswer('');
                    }}
                  >
                    {decisions.map((d, i) => (
                      <option key={i} value={i}>
                        {String(d.objective)}.{String(d.slot)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Answer{' '}
                  <input
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="CLL expression"
                  />
                </label>
                <button disabled={!answer.trim()} onClick={() => void submit('bind')}>
                  Bind answer
                </button>
              </div>
            )}
            <ReportView key={draft.report.revision} report={draft.report} />
          </>
        )}
      </fieldset>
    </main>
  );
}
