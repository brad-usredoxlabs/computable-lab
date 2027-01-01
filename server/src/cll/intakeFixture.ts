import type { IntakeSnapshot } from './proposal.js';
import { parseProposal } from './index.js';

// Closed synthetic input. Nothing in the authored statement supplies a person or a timestamp.
export function intakeFixture(source: string): IntakeSnapshot {
  const { target } = parseProposal(source);
  const identifier = { system: 'demo', value: 'ABC' };
  const sample = {
    kind: 'sample',
    recordId: 'SMP-DEMO',
    requestRef: { kind: 'record', type: 'request', id: 'REQ-DEMO' },
    identifiers: [identifier],
    lifecycleId: 'lab-sample',
    status: 'registered',
  } as const;
  const observation = { person: 'PER-DEMO', identifier, revision: 'obs-v1', at: '2026-01-01T11:00:00Z' };
  return {
    requests: new Map([['REQ-DEMO', 'req-v1']]),
    samples: new Map([
      ['SMP-DEMO', { revision: 'sample-v1', payload: { ...sample, identifiers: [identifier] } }],
    ]),
    observations: new Map([
      ['SCAN-DEMO', { ...observation, event: 'sample_receipt' }],
      [
        'MOVE-DEMO',
        { ...observation, event: 'sample_location', location: 'Shelf 2', at: '2026-01-01T12:00:00Z' },
      ],
    ]),
    proposedIds: Array.from(
      { length: 100 },
      (_, i) => (target === 'sample' ? 'SMP-' : 'RCPT-') + 'PROPOSED-' + (i + 1),
    ),
    usedEvidence: new Set(),
  };
}
