// Synthetic record projections. No experiment or model is executed.
const ref = (id) => ({ kind: 'record', id });
const component = (id, role, value) => ({
  component_ref: ref(id),
  role,
  concentration: { value, unit: '% v/v', basis: 'volume_fraction' },
});
const claim = (id, role, basis, value) => ({
  id,
  subject: 'sample-A',
  revision: id + '-v1',
  property: 'signal',
  scope: 'study',
  value: { type: 'decimal', value, unit: 'AU' },
  role,
  basis,
  authority: 'confirmed',
  resolution: 'bound',
  valid: { at: '2026-01-02T00:00:00Z' },
  recordedAt: '2026-01-02T00:05:00Z',
  evidence: ['source-' + id],
  dependencies: [],
});
export const publication = {
  snapshot: 'synthetic-v1',
  project: 'study',
  asOf: '2026-01-03T00:00:00Z',
  declarations: [
    {
      name: 'screening',
      complete: true,
      claims: [
        { ...claim('target', 'required', 'statement', '20'), valid: { milestone: 'review' } },
        claim('reading', 'observed', 'measurement', '18'),
        {
          ...claim('baseline', 'observed', 'measurement', '14'),
          valid: { at: '2026-01-01T00:00:00Z' },
          recordedAt: '2026-01-01T00:05:00Z',
        },
        {
          ...claim('estimate', 'planned', 'prediction', '17'),
          authority: 'proposed',
          model: {
            id: 'synthetic-signal',
            version: '1',
            inputs: ['baseline'],
            assumptions: ['policy'],
            conditions: ['fixture calibration'],
            uncertainty: null,
          },
        },
        {
          ...claim('policy', 'adjudicated', 'convention', '0'),
          property: 'reference offset',
          authority: 'approved',
          adoption: {
            decision: 'decision-1',
            scope: 'study',
            version: '2',
            effectiveFrom: '2026-01-01T00:00:00Z',
            effectiveUntil: '2027-01-01T00:00:00Z',
          },
        },
      ],
    },
  ],
  aliases: { material: 'MINST-derived', formulation: 'MSPEC-mix', input: 'MINST-medium' },
  origins: ['MINST-medium', 'MINST-source'],
  records: [
    {
      id: 'MINST-derived',
      kind: 'material-instance',
      name: 'Conditioned medium',
      revision: 'derived-1',
      derivation_ref: ref('MDER-history'),
    },
    {
      id: 'MDER-history',
      kind: 'material-derivation',
      name: 'Sample history',
      revision: 'history-1',
      derivation_type: 'conditioning',
      inputs: [ref('MINST-medium'), ref('MINST-source')],
      outputs: [ref('MINST-derived')],
      protocol_ref: ref('PRO-definition'),
      source_event_graph_ref: ref('EVG-actual'),
    },
    { id: 'PRO-definition', kind: 'protocol', name: 'Method', revision: 'protocol-3' },
    { id: 'EVG-actual', kind: 'event-graph', name: 'Recorded execution', revision: 'events-7' },
    {
      id: 'MINST-medium',
      kind: 'material-instance',
      name: 'Starting formulation',
      revision: 'medium-1',
      material_spec_ref: ref('MSPEC-mix'),
    },
    { id: 'MINST-source', kind: 'material-instance', name: 'Source sample', revision: 'source-1' },
    {
      id: 'MSPEC-mix',
      kind: 'material-spec',
      name: 'Named blend',
      revision: 'spec-1',
      formulation: {
        composition: [
          {
            ...component('MAT-base', 'solvent', 90),
            composition: [component('MAT-A', 'solvent', 80), component('MAT-B', 'additive', 20)],
          },
          component('MAT-supplement', 'additive', 10),
        ],
      },
    },
  ],
  denominators: ['/0', '/0/0', '/0/1'].map((path) => ({
    subject: 'MSPEC-mix',
    revision: 'spec-1',
    path,
    basis: 'final',
  })),
  observations: [
    {
      subject: 'MINST-derived',
      revision: 'measurement-2',
      evidence: ['instrument-1'],
      complete: false,
      composition: [
        {
          component_ref: ref('MAT-marker'),
          role: 'other',
          concentration: { value: 2, unit: 'nM', basis: 'molar' },
        },
      ],
    },
  ],
};
