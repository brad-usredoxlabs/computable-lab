import { useEffect, useRef, useState } from 'react';
import './CllInspector.css';

type Row = Record<string, unknown>;
type Selection = { start: number; end: number; line: number; column: number };
const isRow = (r: unknown): r is Row => r !== null && typeof r === 'object' && !Array.isArray(r);
const label = (...fields: unknown[]) => fields.filter((x) => typeof x === 'string').join(' · ');
const encoder = new TextEncoder();

// Convert only on selection. A byte offset in the middle of a character is invalid.
export function coordinates(source: string, span: unknown): Selection {
  if (!isRow(span)) throw Error('Missing source location.');
  const { start, end } = span;
  const bytes = encoder.encode(source);
  if (
    typeof start !== 'number' ||
    typeof end !== 'number' ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end > bytes.length
  )
    throw Error('Source range outside this document.');
  const decoder = new TextDecoder('utf8', { fatal: true, ignoreBOM: true });
  const prefix = decoder.decode(bytes.subarray(0, start));
  const selected = decoder.decode(bytes.subarray(start, end));
  const lines = prefix.split('\n');
  return {
    start: prefix.length,
    end: prefix.length + selected.length,
    line: lines.length,
    column: lines[lines.length - 1].length + 1,
  };
}

async function digest(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function parseReport(text: string) {
  const value: unknown = JSON.parse(text);
  if (
    !isRow(value) ||
    value.version !== '0.1' ||
    !isRow(value.document) ||
    !Array.isArray(value.results) ||
    !Array.isArray(value.diagnostics) ||
    (!value.results.length && !value.diagnostics.length) ||
    typeof value.complete !== 'boolean' ||
    !['ok', 'error'].includes(String(value.status))
  )
    throw Error('Choose a CLL 0.1 JSON report generated with --include-source.');
  const { source, sourceDigest, revision, context, profile } = value.document;
  if (
    typeof source !== 'string' ||
    typeof revision !== 'string' ||
    typeof context !== 'string' ||
    typeof sourceDigest !== 'string' ||
    (profile !== 'fixture' && profile !== 'offline') ||
    ![...value.results, ...value.diagnostics].every((r) => isRow(r) && r.revision === revision) ||
    !value.results.every((r) => r.context === context)
  )
    throw Error('Invalid or mixed draft revisions.');
  const verified = !!globalThis.crypto?.subtle;
  if (
    verified &&
    ((await digest(source)) !== sourceDigest ||
      (await digest(JSON.stringify(['0.1', sourceDigest, context]))) !== revision)
  )
    throw Error('Source or revision does not match the report.');
  return {
    source,
    revision,
    profile,
    verified,
    proposalModel:
      isRow(value.authoring) && typeof value.authoring.model === 'string' ? value.authoring.model : undefined,
    insertOnly:
      value.results.length > 0 &&
      value.results.every(
        (r) => isRow(r.entries) && isRow(r.entries.plan) && r.entries.plan.purpose === 'record-proposal',
      ),
    readyForPreview:
      isRow(value.authoring) &&
      !value.diagnostics.length &&
      value.results.length > 0 &&
      value.results.every((r) => isRow(r.entries) && isRow(r.entries.plan) && r.entries.plan.ready === true),
    complete: value.complete,
    results: value.results as Row[],
    diagnostics: value.diagnostics as Row[],
  };
}
type Report = Awaited<ReturnType<typeof parseReport>>;

function Evidence({ name, value, select }: { name: string; value: unknown; select: (s: unknown) => void }) {
  const [open, setOpen] = useState(false);
  if (value === null || typeof value !== 'object')
    return (
      <div>
        <b>{name}</b> {JSON.stringify(value)}
      </div>
    );
  const entries = Object.entries(value);
  const row = isRow(value) ? value : {};
  const title = label(row.id ?? row.objective ?? row.event_type ?? row.slot ?? row.kind, row.status);
  return (
    <div className="cll-node">
      <button type="button" disabled={!entries.length} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '−' : '+'} {name} {title} ({entries.length})
      </button>
      {isRow(row.span) && (
        <button type="button" onClick={() => select(row.span)}>
          Locate
        </button>
      )}
      {open && entries.map(([key, v]) => <Evidence key={key} name={key} value={v} select={select} />)}
    </div>
  );
}

export function ReportView({ report }: { report: Report }) {
  const [range, setRange] = useState<Selection>();
  const [error, setError] = useState('');
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    if (range) mark.current?.scrollIntoView?.({ block: 'center' });
  }, [range]);
  const select = (span: unknown) => {
    try {
      setRange(coordinates(report.source, span));
      setError('');
    } catch {
      setRange(undefined);
      setError('Invalid source location in this report.');
    }
  };
  const { source, revision, profile, complete, results, diagnostics } = report;
  return (
    <>
      <p>
        {profile} · {report.proposalModel && 'Proposed by ' + report.proposalModel + ' · '}
        {report.insertOnly
          ? 'Record proposal · No writes'
          : report.readyForPreview
            ? 'Logical plan ready for preview'
            : complete
              ? 'Complete'
              : 'Incomplete'}{' '}
        · Revision <code>{revision}</code>
      </p>
      {!report.verified && (
        <p role="status">This browser cannot check source digests here. Use HTTPS or localhost to verify.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="cll-columns">
        <section>
          <h2>
            Source{' '}
            {range && (
              <small>
                Line {range.line}, column {range.column}
              </small>
            )}
          </h2>
          <pre>
            {range ? (
              <>
                {source.slice(0, range.start)}
                <mark ref={mark}>{source.slice(range.start, range.end) || '▏'}</mark>
                {source.slice(range.end)}
              </>
            ) : (
              source
            )}
          </pre>
        </section>
        <section>
          <h2>Diagnostics ({diagnostics.length})</h2>
          {!diagnostics.length && <p>No diagnostics in this report.</p>}
          {diagnostics.map((d, i) => (
            <button
              type="button"
              className="cll-issue"
              key={i}
              disabled={!d.span}
              onClick={() => select(d.span)}
            >
              <strong>{label(d.objective, d.slot, d.severity)}</strong>
              {label(d.reason ?? d.message, d.next)}
              <small>{label(d.code, d.expected, d.blocks)}</small>
            </button>
          ))}
          <h2>Evidence</h2>
          {results.map((r, i) => {
            const entries = isRow(r.entries) ? r.entries : {};
            const plan = isRow(entries.plan) ? entries.plan : {};
            return (
              <div key={i}>
                <h3>{label(r.topic, r.objective) || 'Declaration check'}</h3>
                {plan.purpose === 'record-proposal' && (
                  <p>
                    {label(plan.operation, 'INTO', plan.target)} ·{' '}
                    {plan.ready ? 'Fields resolved' : 'Needs input'} · Host review pending
                  </p>
                )}
                {isRow(plan.review) && isRow(plan.review.readiness) && (
                  <section aria-label="Dependency review">
                    <p>
                      {['planning', ...('layout' in plan.review.readiness && (plan.review.layoutProjection || plan.operation === 'serial_dilution') ? ['layout'] : []), 'simulation', 'execution']
                        .map(
                          (stage) =>
                            stage +
                            (isRow(plan.review) &&
                            isRow(plan.review.readiness) &&
                            plan.review.readiness[stage]
                              ? ' ready'
                              : ' blocked'),
                        )
                        .join(' · ')}
                    </p>
                    {Array.isArray(plan.review.provisional) &&
                      plan.review.provisional
                        .filter(isRow)
                        .map((c, i) => (
                          <p key={i}>
                            {label(
                              c.name,
                              c.field,
                              Array.isArray(c.inferred) && c.inferred.includes('domain')
                                ? 'Inferred domain'
                                : 'Domain',
                              c.domain,
                              c.reason,
                              c.expiresAt ? 'Expires ' + String(c.expiresAt) : 'Proposal only',
                            )}
                          </p>
                        ))}
                    {Array.isArray(plan.review.permanentBlockers) && (
                      <p>Permanent use requires resolution of {plan.review.permanentBlockers.join(', ')}.</p>
                    )}
                  </section>
                )}
                {Array.isArray(plan.obligations) &&
                  plan.obligations.filter(isRow).map((o, j) => (
                    <button type="button" key={j} disabled={!o.span} onClick={() => select(o.span)}>
                      {label(o.id, o.status, o.reason)}
                    </button>
                  ))}
                <Evidence name="Result" value={r} select={select} />
              </div>
            );
          })}
          <Evidence name="Diagnostics" value={diagnostics} select={select} />
        </section>
      </div>
    </>
  );
}

export function CllInspector() {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const request = useRef(0);
  async function load(file: File) {
    const id = ++request.current;
    setReport(undefined);
    setError('');
    try {
      if (file.size > 16 * 1024 * 1024) throw Error('Report exceeds 16 MiB.');
      const parsed = await parseReport(
        new TextDecoder('utf8', { fatal: true }).decode(await file.arrayBuffer()),
      );
      if (id === request.current) setReport(parsed);
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : 'Cannot read report.');
    }
  }
  return (
    <main className="cll-inspector">
      <header>
        <div>
          <small>COMPUTABLE LAB / LOCAL REPORT</small>
          <h1>CLL inspector</h1>
          <a href="/cll/author">Author a design →</a>
        </div>
        <label>
          Open report{' '}
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void load(file);
              e.target.value = '';
            }}
          />
        </label>
      </header>
      <p>Read-only snapshot. Files stay in this browser. No commands run on import.</p>
      {error && <p role="alert">{error}</p>}
      {report ? (
        <ReportView key={request.current} report={report} />
      ) : (
        <section>
          <h2>Create a report</h2>
          <p>
            Use check, show or explain with JSON output and the original source. Select a diagnostic or
            obligation to highlight its location.
          </p>
          <pre>
            ./scripts/cll explain plan --fixture --format json --include-source examples/cll/read-preview.cll
            &gt; report.json
          </pre>
        </section>
      )}
    </main>
  );
}
