import { v4 as uuid } from 'uuid';
import { useState } from 'react';
import { request } from '../shared/api/client';

type Candidate = { recordId: string; revision: string; compatible: boolean };
type Review = {
  actor: string;
  operation?: string;
  diff?: { field: string; before: string | null; after: string }[];
  writes: { payload: Record<string, string> }[];
  installation: string;
  review: Record<string, unknown>;
  canApprove: boolean;
  duplicates: Candidate[];
  status: string;
};
type Props = {
  source: string;
  revision: string;
  physical: boolean;
  busy: (value: boolean) => void;
  revise: () => void;
};
export function InsertReview({ source, revision, physical, busy, revise }: Props) {
  const [key] = useState(() => uuid());
  const [attested, setAttested] = useState(false);
  const [review, setReview] = useState<Review>();
  const [receipt, setReceipt] = useState<{ status: string }>();
  const [error, setError] = useState('');
  async function submit(decision?: 'approve' | 'discard' | 'reuse', candidate?: Candidate) {
    busy(true);
    setError('');
    try {
      if (!decision) {
        setReview(
          await request<Review>('/cll/review/prepare', {
            method: 'POST',
            body: JSON.stringify({ source, revision, requestKey: key, attested }),
          }),
        );
      } else {
        const reuse = candidate ? { recordId: candidate.recordId, revision: candidate.revision } : undefined;
        const result = await request<{ status: string }>('/cll/review/decide', {
          method: 'POST',
          body: JSON.stringify({ ...review?.review, decision, reuse }),
        });
        if (decision === 'discard') revise();
        else setReceipt(result);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot confirm this operation. Retry the same review.');
    } finally {
      busy(false);
    }
  }
  return (
    <section aria-label="Permanent record review">
      <h3>Permanent record review</h3>
      {error && <p role="alert">{error}</p>}
      {receipt ? (
        <>
          <p role="status">Record {receipt.status}</p>
          <pre>{JSON.stringify(receipt, null, 2)}</pre>
        </>
      ) : review ? (
        <>
          <p>
            Reviewing as {review.actor} on installation {review.installation.slice(0, 12)}. Approval covers
            only the changes shown below.
          </p>
          {review.diff && (
            <table>
              <caption>{review.operation} · proposed changes</caption>
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Before</th>
                  <th>After</th>
                </tr>
              </thead>
              <tbody>
                {review.diff.map((item) => (
                  <tr key={item.field}>
                    <th scope="row">{item.field}</th>
                    <td>{item.before ?? 'Absent'}</td>
                    <td>{item.after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!review.diff &&
            review.writes.map((write, i) => (
              <table key={i}>
                <caption>Proposed record</caption>
                <tbody>
                  {Object.entries(write.payload).map(([field, value]) => (
                    <tr key={field}>
                      <th scope="row">{field}</th>
                      <td>{String(value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          <details>
            <summary>Full review, dependencies and ownership</summary>
            <pre>{JSON.stringify(review, null, 2)}</pre>
          </details>
          {review.canApprove ? (
            <button onClick={() => void submit('approve')}>
              {review.status === 'accepted'
                ? 'Recover receipt'
                : review.operation === 'UPDATE'
                  ? 'Approve update'
                  : review.operation === 'RETIRE'
                    ? 'Approve retirement'
                    : 'Approve creation of one record'}
            </button>
          ) : (
            <p>Possible duplicate. Check the existing record before proceeding.</p>
          )}
          {review.duplicates
            .filter((c) => c.compatible && review.status !== 'accepted')
            .map((c) => (
              <button key={c.recordId} onClick={() => void submit('reuse', c)}>
                Reuse {c.recordId}
              </button>
            ))}
          {review.status !== 'accepted' && (
            <button onClick={() => void submit('discard')}>Discard review and revise</button>
          )}
        </>
      ) : (
        <>
          <p>Preparing a review saves a draft. A separate approval applies the change.</p>
          {physical && (
            <label>
              <input type="checkbox" checked={attested} onChange={(e) => setAttested(e.target.checked)} />I
              confirm this physical item exists.
            </label>
          )}
          <button disabled={physical && !attested} onClick={() => void submit()}>
            Prepare review
          </button>
        </>
      )}
    </section>
  );
}
