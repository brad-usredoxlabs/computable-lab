// Synthetic, immutable by convention. Never load a user-supplied snapshot here.
function table(name, fields, data, argument, asOf) {
  return {
    name,
    fields,
    argument,
    asOf,
    rows: data.map((values) => {
      const key = [name, argument, asOf ?? 'current', values.id].join('/');
      return { key, values, evidence: [key] };
    }),
  };
}
const fields = {
  id: 'text',
  row_index: 'decimal',
  column_index: 'decimal',
  occupied: 'boolean',
  unused: 'boolean',
  eligible_purpose: 'boolean',
};
function positions(plate, time, states) {
  return table(
    'positions',
    fields,
    states.map(([id, occupied, unused]) => ({
      id,
      row_index: id[0] === 'A' ? '0' : '1',
      column_index: String(Number(id.slice(1)) - 1),
      occupied,
      unused,
      eligible_purpose: true,
    })),
    plate,
    time,
  );
}
const samples = table(
  'samples',
  { id: 'text', status: 'text', received_at: 'datetime', elapsed: '[h]' },
  [
    { id: 'S2', status: 'received', received_at: '2026-01-02T00:00:00Z', elapsed: '12' },
    { id: 'S1', status: 'received', received_at: '2026-01-01T00:00:00Z', elapsed: '36' },
    { id: 'S3', status: 'pending', received_at: { reason: 'not-recorded' }, elapsed: '0' },
  ],
  'study',
);
const readings = table(
  'readings',
  { id: 'text', sample_id: 'text', score: 'decimal' },
  [
    { id: 'R2', sample_id: 'S1', score: '2' },
    { id: 'R1', sample_id: 'S1', score: '0' },
    { id: 'R3', sample_id: 'S4', score: { reason: 'unmeasured' } },
  ],
  'study',
);
export const fixture = {
  id: 'synthetic-v1',
  project: 'study',
  units: {
    h: { dimension: 'duration', scale: '1' },
    d: { dimension: 'duration', scale: '24' },
    mL: { dimension: 'volume', scale: '1' },
  },
  tables: [
    samples,
    readings,
    positions('plate', undefined, [
      ['B2', false, { reason: 'unknown' }],
      ['A2', false, true],
      ['A1', false, true],
      ['B1', true, false],
    ]),
    positions('prior_plate', 'yesterday_close', [
      ['A1', true, false],
      ['B1', false, true],
    ]),
    positions('prior_plate', undefined, [
      ['A1', false, false],
      ['B1', true, false],
    ]),
  ],
  relations: [
    {
      name: 'sample_readings',
      from: 'samples',
      to: 'readings',
      edges: [0, 1].map((i) => ({
        from: samples.rows[1].key,
        to: readings.rows[i].key,
        evidence: ['link-' + i],
      })),
    },
  ],
};
