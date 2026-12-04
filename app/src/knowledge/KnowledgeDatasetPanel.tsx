import { v4 as uuidv4 } from 'uuid'
import { useState, type FormEvent } from 'react';
import { request } from '../shared/api/client';
import { API_BASE, getCurrentUserId, getSessionToken } from '../shared/api/base';
import { KnowledgePanel, Select, post, useOperation, values, type Choice, type Pin } from './KnowledgePanel';

interface Decision {
  origin: string;
  observation: Pin;
  value?: number;
  unit?: string;
  splitKey?: string;
  reasons: string[];
  state: string;
  symbol?: string;
  status: string;
}
interface Snapshot {
  rows: Decision[];
  exclusions: Decision[];
}
function Dataset({ choices }: { choices: Choice[] }) {
  const obs = choices.filter((x) => x.kind === 'paper-observation'),
    existing = choices.filter((x) => x.kind === 'analysis-output-artifact');
  const [snapshot, setSnapshot] = useState<Snapshot>(),
    [id, setId] = useState(''),
    [receipt, setReceipt] = useState(''),
    [exportId, setExportId] = useState('');
  const { act, busy, error, live } = useOperation();
  const load = async (id: string) => {
    setSnapshot(undefined);
    setReceipt('');
    setId('');
    const table = await request<Snapshot>('/knowledge/datasets/' + encodeURIComponent(id), {
      cache: 'no-store',
    });
    setSnapshot(table);
    setId(id);
    setExportId(uuidv4());
  };
  function build(e: FormEvent<HTMLFormElement>) {
    const observations = new FormData(e.currentTarget).getAll('observations');
    const { profile, reference } = values(e);
    void act(async () => {
      setSnapshot(undefined);
      setReceipt('');
      const result = await post<{ artifact: Pin }>('datasets', { profile, reference, observations });
      await load(result.artifact.id);
    });
  }
  async function download() {
    const user = getCurrentUserId(),
      session = getSessionToken();
    const response = await fetch(API_BASE + '/knowledge/datasets/' + encodeURIComponent(id) + '/export', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...(user ? { 'x-user-id': user } : {}),
        ...(session ? { 'x-cl-session': session } : {}),
      },
      body: JSON.stringify({ requestId: exportId }),
    });
    if (!response.ok) {
      setSnapshot(undefined);
      setReceipt('');
      throw new Error('The dataset could not be exported. Reopen it to check access.');
    }
    const blob = await response.blob();
    if (!live.current || user !== getCurrentUserId() || session !== getSessionToken()) return;
    const url = URL.createObjectURL(blob),
      link = document.createElement('a');
    link.href = url;
    link.download = id + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setReceipt(response.headers.get('X-Export-Receipt') ?? 'Recorded');
  }
  return (
    <fieldset disabled={busy}>
      <form onSubmit={build}>
        <label>
          Dataset task
          <select name="profile">
            <option value="comparison">Treated-to-control share fold changes</option>
            <option value="individual">Absolute shares by biological unit</option>
          </select>
        </label>
        <Select name="reference" label="Reference observation" items={obs} />
        <label>
          Candidate observations
          <select multiple name="observations" required>
            {obs.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label} · {x.id}
              </option>
            ))}
          </select>
        </label>
        <button>Freeze dataset</button>
      </form>
      {existing.length > 0 && (
        <form
          onSubmit={(e) => {
            const { artifact } = values(e);
            void act(() => load(artifact));
          }}
        >
          <Select name="artifact" label="Saved dataset" items={existing} />
          <button>Reopen snapshot</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {snapshot && (
        <section>
          <h4>
            {snapshot.rows.length} eligible · {snapshot.exclusions.length} excluded or unresolved
          </h4>
          <table>
            <thead>
              <tr>
                <th>Observation</th>
                <th>Source experiment</th>
                <th>Value</th>
                <th>Eligibility</th>
              </tr>
            </thead>
            <tbody>
              {[...snapshot.rows, ...snapshot.exclusions].map((r) => (
                <tr key={r.observation.id}>
                  <td>{r.observation.id}</td>
                  <td>{r.splitKey}</td>
                  <td>
                    {r.origin === 'derived' && r.value !== undefined
                      ? '≈ ' + r.value.toLocaleString(undefined, { maximumSignificantDigits: 2 })
                      : (r.value ?? r.symbol ?? r.state)}{' '}
                    {r.unit}
                  </td>
                  <td>{[r.status, ...r.reasons].join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button onClick={() => void act(download)}>Download snapshot JSON</button>
          {receipt && <p role="status">Export receipt {receipt}</p>}
        </section>
      )}
    </fieldset>
  );
}
export function KnowledgeDatasetPanel() {
  return (
    <KnowledgePanel title="Observation datasets">{(choices) => <Dataset choices={choices} />}</KnowledgePanel>
  );
}
