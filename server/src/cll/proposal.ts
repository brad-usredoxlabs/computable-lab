// Experimental planning only. Inputs are authorized snapshots, never record stores.
import { parseProposal } from './index.js';
import { readCll, type Snapshot } from './read.js';
import type { ResolutionContext } from './resolve.js';
import * as resolver from './resolve.js';
import * as parser from './index.js';
import { sourceTools } from './source.js';
const { resolveSource } = sourceTools(parser, resolver);

type Identifier = { system: string; value: string };
type RequestRef = { kind: 'record'; type: 'request'; id: string };
type Sample = {
  kind: 'sample';
  recordId: string;
  requestRef: RequestRef;
  identifiers: Identifier[];
  lifecycleId: 'lab-sample';
  status: string;
  storageLocation?: string;
};
type Observation = {
  revision: string;
  person: string;
  at: string;
  identifier: Identifier;
  location?: string;
  event: 'sample_receipt' | 'sample_location';
};
export type IntakeSnapshot = {
  requests: Map<string, string>;
  samples: Map<string, { revision: string; payload: Sample }>;
  observations: Map<string, Observation>;
  proposedIds: string[];
  usedEvidence: Set<string>;
};
function reject(reason: string): never {
  throw Error(reason);
}
const barcode = (id: Identifier) => JSON.stringify([id.system, id.value]);

export function proposeRows(
  source: string,
  context: ResolutionContext,
  snapshot: Snapshot,
  intake: IntakeSnapshot,
) {
  const { target, operation, columns, input } = parseProposal(source);
  const rows = (() => {
    if (Array.isArray(input))
      return input.map((row) => ({
        values: row.map((v) =>
          v.kind === 'string'
            ? v.value
            : v.kind === 'reference' && v.form === 'key'
              ? { ref: v.value }
              : null,
        ),
        evidence: [] as string[],
      }));
    const { complete, results } = readCll(
      { kind: 'document', version: '0.1', span: input.span, statements: [input], comments: [] },
      snapshot,
    );
    const result = results[0];
    if (!complete || result?.kind !== 'select' || result.columns.some((c) => c.type !== 'text'))
      return reject('An authorized text projection is required.');
    return result.rows.map((row) => ({
      values: row.values.map((v) => (typeof v === 'string' ? v : null)),
      evidence: row.evidence,
    }));
  })();
  if (!rows.length || rows.length > 100) reject('Expected 1 to 100 rows.');
  const keys = new Set<string>();
  const unique = (key: string) => {
    if (keys.has(key)) reject('Duplicate identity in proposal.');
    keys.add(key);
  };
  const proposals = rows.map(({ values, evidence }, index) => {
    try {
      if (values.length !== columns.length) reject('Row arity mismatch.');
      const fields = new Map(columns.map((field, i) => [field, values[i]]));
      const text = (k: string) => {
        const v = fields.get(k);
        return typeof v === 'string' && v.trim() ? v : reject('Missing text field ' + k);
      };
      const ref = (k: string) => {
        const v = fields.get(k);
        return v && typeof v === 'object' && v.ref.trim() ? v.ref : reject('Missing exact reference ' + k);
      };
      const exact = (names: string[]) => {
        if (names.length !== columns.length || names.some((k) => !fields.has(k)))
          reject('Invalid or protected fields.');
      };
      if (operation === 'INSERT' && target === 'sample') {
        exact(['requestRef', 'system', 'barcode']);
        const id = ref('requestRef'),
          revision = intake.requests.get(id) ?? reject('Unavailable request.');
        const identifier = { system: text('system'), value: text('barcode') };
        unique(barcode(identifier));
        const recordId = intake.proposedIds[index] ?? reject('No host identity.');
        unique(recordId);
        if (
          intake.samples.has(recordId) ||
          [...intake.samples.values()].some((s) =>
            s.payload.identifiers.some((i) => barcode(i) === barcode(identifier)),
          )
        )
          reject('Sample already registered.');
        const sample: Sample = {
          kind: 'sample',
          recordId,
          requestRef: { kind: 'record', type: 'request', id },
          identifiers: [identifier],
          lifecycleId: 'lab-sample',
          status: 'registered',
        };
        return { sample, pins: [{ id, revision }] };
      }
      if (operation === 'RECORD') {
        exact(['sampleRef', 'evidenceRef']);
        if (target !== 'sample_receipt' && target !== 'sample_location') reject('Unknown event.');
        const id = ref('sampleRef'),
          key = ref('evidenceRef');
        unique(id);
        unique(key);
        const { payload, revision } = intake.samples.get(id) ?? reject('Unavailable sample.');
        const obs = intake.observations.get(key) ?? reject('Unavailable observation.');
        if (
          id !== payload.recordId ||
          obs.event !== target ||
          !obs.person ||
          !Number.isFinite(Date.parse(obs.at)) ||
          !obs.revision ||
          intake.usedEvidence.has(key) ||
          !payload.identifiers.some((i) => barcode(i) === barcode(obs.identifier))
        )
          reject('Observation does not support this event.');
        const pins = [
          { id, revision },
          { id: key, revision: obs.revision },
        ];
        if (target === 'sample_location') {
          if (!['received', 'accessioned', 'in_progress'].includes(payload.status) || !obs.location?.trim())
            return reject('Location needs a received sample and placement evidence.');
          return {
            sample: { ...payload, storageLocation: obs.location },
            pins,
            actor: obs.person,
            at: obs.at,
          };
        }
        if (payload.status !== 'registered') reject('Sample must be registered.');
        const recordId = intake.proposedIds[index] ?? reject('No host identity.');
        unique(recordId);
        const receivedByRef = { kind: 'record', type: 'person', id: obs.person };
        const receipt = {
          kind: 'sample-receipt',
          recordId,
          identifier: obs.identifier,
          requestRef: payload.requestRef,
          sampleRef: { kind: 'record', type: 'sample', id },
          receivedAt: obs.at,
          receivedByRef,
        };
        return {
          receipt,
          sample: {
            ...payload,
            status: 'received',
            receipt: {
              receivedAt: obs.at,
              receivedByRef,
              receiptRef: { kind: 'record', type: 'sample-receipt', id: recordId },
            },
          },
          pins,
        };
      }
      // Resolve each row through the published single-record contract.
      const statement =
        'INSERT INTO ' +
        target +
        ' (' +
        columns.join(',') +
        ') VALUES (' +
        columns.map((k) => JSON.stringify(text(k))).join(',') +
        ');';
      const result = resolveSource(statement, context);
      const plan = resolver.planObjective(result.objectives[0]!);
      if (!('supplied' in plan) || !plan.ready || !result.complete) reject('Incomplete row.');
      const identity = plan.duplicates.keys.map((k) => plan.supplied[k]);
      unique(JSON.stringify(identity.every(Boolean) ? identity : [plan.supplied.name]));
      return { plan, evidence };
    } catch (error) {
      throw Error(
        'Row ' + (index + 1) + ' · ' + (error instanceof Error ? error.message : 'Invalid proposal'),
      );
    }
  });
  return { operation, target, snapshot: snapshot.id, proposals, applied: false, approvable: false };
}
