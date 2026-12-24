import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { cllChat } from './chat.js';

it('keeps speculative discussion outside the adapter and restricts model proposals to the requested operation', async () => {
  const complete = vi.fn();
  const ai = { model: 'qwen', client: { complete } };
  const proposal = (source: string) =>
    complete.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify({ source }) } }] });
  await cllChat('What if we studied conditioned medium?', ai);
  expect(complete).not.toHaveBeenCalled();
  const source = readFileSync(new URL('../../../examples/cll/screening.cll', import.meta.url), 'utf8');
  proposal(source.slice(source.indexOf('DESIGN'), source.indexOf('EXPLAIN')));
  const report = await cllChat('/cll design draft screening', ai);
  expect(report.success).toBe(true);
  expect(report.cllDesign).toMatchObject({
    version: 1,
    applied: false,
    statement: { kind: 'design', name: 'screening' },
  });
  expect(report.cllDesign?.decisions.map((d) => d.field)).toEqual(
    expect.arrayContaining(['source_column', 'target', 'replicates']),
  );
  expect(report.cllDesign?.diagnostics.some((d) => d.slot === 'direction')).toBe(false);
  expect(report.notes?.join(' ')).toContain('screening · medium.label · RPMI');
  expect(report.notes?.join(' ')).toContain('symbolic-requirement');
  expect(complete.mock.calls[0][0].tools).toBeUndefined();
  const insert = 'INSERT INTO material(name,domain) VALUES ("RPMI","media") AS medium;';
  expect(await cllChat('/cll source ' + insert, ai)).not.toHaveProperty('cllDesign');
  proposal(insert);
  expect((await cllChat('/cll design register RPMI', ai)).success).toBe(false);
  expect((await cllChat('/cll source ' + insert, ai)).notes?.join(' ')).toContain('biologist-approval');
  proposal(insert);
  expect((await cllChat('/cll insert register RPMI', ai)).notes?.join(' ')).toContain('biologist-approval');
  proposal('DESIGN check USING read;');
  expect((await cllChat('/cll insert register RPMI', ai)).success).toBe(false);
  expect(complete).toHaveBeenCalledTimes(4);
});

it('asks only actionable decisions, including implicit preview requirements, with stable revision IDs', async () => {
  const src = readFileSync(new URL('../../../examples/cll/screening.cll', import.meta.url), 'utf8');
  const command = '/cll source ' + src.slice(src.indexOf('DESIGN'), src.indexOf('EXPLAIN'));
  const draft = await cllChat(command);
  const requests = draft.clarificationRequests!;
  expect(requests.map((q) => q.cllDecision?.field).sort()).toEqual([
    'factor',
    'milestone',
    'points',
    'replicates',
    'source_column',
    'target',
    'volumeUl',
  ]);
  expect(new Set(requests.map((q) => q.id)).size).toBe(requests.length);
  expect(
    requests.every((q) => q.origin === 'harness' && q.cllDecision?.revision === draft.cllDesign?.revision),
  ).toBe(true);
  expect((await cllChat(command)).clarificationRequests).toEqual(requests);
  const revised = await cllChat(command.replace('DESIGN screening', 'DESIGN changed'));
  expect(revised.clarificationRequests?.[0]?.id).not.toBe(requests[0]?.id);
  expect(
    await cllChat('/cll source DESIGN sample USING read(labware=@assay_plate, mode="alpha");'),
  ).not.toHaveProperty('clarificationRequests');
});

it('binds design card answers deterministically and preserves blockers and original constraints', async () => {
  const { modelProposal, reviseDesign } = await import('./chat.js');
  const src = readFileSync(new URL('../../../examples/cll/screening.cll', import.meta.url), 'utf8');
  const original = src.slice(src.indexOf('DESIGN'), src.indexOf('EXPLAIN')).trim();
  const draft = await modelProposal({ cll: original });
  const values: Record<string, string> = {
    factor: '1:10',
    points: '8',
    volumeUl: '100 µL',
    replicates: '1',
    source_column: '1',
    target: 'assay',
    milestone: 'review',
  };
  const answers = draft.clarificationRequests!.map((q) => ({
    requestId: q.id,
    value: values[q.cllDecision!.field]!,
  }));
  const result = await reviseDesign(draft.cllDesign!, answers.reverse());
  expect(result.cllDesign?.source.startsWith(original)).toBe(true);
  expect(result.cllDesign?.bindings).toHaveLength(7);
  expect(result.cllDesign?.source).toContain('BIND screening.factor = 10;');
  expect(result.cllDesign?.source).toContain('BIND screening.volumeUl = 100[uL];');
  expect(result.cllDesign?.diagnostics.some((d) => d.code === 'CLL_STATE_UNVERIFIED')).toBe(true);
  expect(result.cllDesign?.review.readiness.simulation).toBe(false);
  expect(result.clarificationRequests).toBeUndefined();
  expect(result.cllDesign?.revision).toBe(
    (await reviseDesign(draft.cllDesign!, answers.reverse())).cllDesign?.revision,
  );
  expect((await modelProposal({ cll: result.cllDesign!.source })).success).toBe(false);
});

it('keeps invalid answers open, isolates siblings and rejects stale or injected answers', async () => {
  const { modelProposal, reviseDesign } = await import('./chat.js');
  const draft = await modelProposal({
    cll: 'DESIGN sample USING serial_dilution WITH factor=?scale, points=?count;',
  });
  const answer = (field: string, value: string) => ({
    requestId: draft.clarificationRequests!.find((q) => q.cllDecision!.field === field)!.id,
    value,
  });
  const result = await reviseDesign(draft.cllDesign!, [
    answer('count', '3'),
    answer('scale', '1"10'),
    answer('volumeUl', '3; OPEN plate_layout;'),
  ]);
  expect(result.cllDesign?.bindings.map((b) => b.slot)).toEqual(['count']);
  expect(result.cllDesign?.source).not.toContain('OPEN');
  expect(result.clarificationRequests?.find((q) => q.cllDecision?.field === 'scale')?.prompt).toContain(
    'greater than one',
  );
  await expect(reviseDesign(result.cllDesign!, [answer('scale', '4')])).rejects.toThrow(/current/);
});

it('grounds the questions in the source, destination and required state regardless of slot names', async () => {
  const { modelProposal, reviseDesign } = await import('./chat.js');
  const draft = await modelProposal({
    cll: `DESIGN screen USING serial_dilution
    FROM column_of(column=?start, library=library("Cayman Natural Compounds Library"))
    ON ?destination WITH points=?length, volumeUl=?amount
    REQUIRE EACH w IN wells(?destination) SATISFIES cell_count(w, "HepG2") = 30000 AT ?when;`,
  });
  const q = (slot: string) => draft.clarificationRequests!.find((r) => r.cllDecision!.field === slot)!;
  expect(q('start').prompt).toContain('Which column of Cayman Natural Compounds Library');
  expect(q('destination').prompt).toBe(
    'Which plate should receive the dilution series from Cayman Natural Compounds Library?',
  );
  expect(q('destination').cllDecision?.expected).toBe('labware');
  expect(q('length').prompt).toContain('How many points');
  expect(q('when').prompt).toBe('When should each well contain 30,000 HepG2 cells?');
  expect(q('when').cllDecision?.suggestions).toContain('At compound addition');
  const revised = await reviseDesign(draft.cllDesign!, [
    { requestId: q('when').id, value: 'At review' },
    { requestId: q('amount').id, value: '12 µL' },
  ]);
  expect(revised.cllDesign?.source).toContain('BIND screen.when = milestone("At review");');
  expect(revised.cllDesign?.source).toContain('BIND screen.amount = 12[uL];');
  expect(revised.clarificationRequests?.some((r) => r.prompt === q('destination').prompt)).toBe(true);
});

it('uses bound labels, keeps shared milestone requirements together and never guesses cell identity', async () => {
  const result = await cllChat(`/cll source DESIGN screen USING serial_dilution
 FROM column_of(library(?collection),?column) ON ?plate
 REQUIRE EACH w IN wells(?plate) SATISFIES cell_count(w,"Line A cells")=1200 AT ?time
 REQUIRE EACH w IN wells(?plate) SATISFIES cell_count(w,"Line B")=400 AT ?time;
 BIND screen.collection="Collection B";`);
  const prompts = result.clarificationRequests!.map((q) => q.prompt);
  expect(prompts.some((p) => p.includes('Which column of Collection B'))).toBe(true);
  expect(prompts.filter((p) => p.includes('each well'))).toEqual([
    'When should each well contain 1,200 Line A cells and 400 Line B cells?',
  ]);
});

it('distinguishes nested input roles and retains non-equality predicates without changing their meaning', async () => {
  const result = await cllChat(`/cll source DESIGN sample USING serial_dilution
 FROM column_of(library(?origin),?whereFrom) ON ?plate WITH instrument=pipette(?width)
 REQUIRE EACH w IN wells(?plate) SATISFIES cell_count(w,"Line Δ") >= 25 AT ?time;`);
  const q = (slot: string) => result.clarificationRequests!.find((r) => r.cllDecision?.field === slot)!;
  expect(q('origin').prompt).toContain('Which library');
  expect(q('width').prompt).toContain('channels');
  expect(q('time').prompt).toContain('cell_count(w,"Line Δ") >= 25');
  expect(q('time').cllDecision?.suggestions).toBeUndefined();
});

it.each(['labware(label = ?target_plate)', 'labware(?target_plate)'])(
  'renders a nested destination and binds its label as text for %s',
  async (target) => {
    const { modelProposal, reviseDesign } = await import('./chat.js');
    const draft = await modelProposal({
      cll: `DESIGN hepg2_cayman_serial_dilution USING serial_dilution FROM column_of(library("Cayman Natural Compounds Library"), ?source_column) ON ${target} WITH factor = ?factor, points = ?points, replicates = ?replicates, volumeUl = ?volume, direction = left_to_right, environment = manual_bench, operator = biologist, instrument = pipette(channels = 8), medium = material(label = "RPMI") REQUIRE EACH well IN wells(${target}) SATISFIES cell_count(well, "HepG2") = 30000 AT ?milestone;`,
    });
    expect(draft.cllDesign?.form).toEqual({
      title: 'Serial dilution · Cayman Natural Compounds Library',
      details: ['manual bench', 'biologist', '8-channel pipette', 'RPMI', 'left-to-right'],
    });
    const questions = draft.clarificationRequests!;
    expect(questions.map((q) => q.cllDecision?.label ?? q.prompt)).toEqual([
      'Source column',
      'Destination plate',
      'Dilution factor',
      'Dilution points',
      'Replicates',
      'Transfer volume (µL)',
      'When should each well contain 30,000 HepG2 cells?',
    ]);
    expect(questions[1]?.cllDecision).toMatchObject({ expected: 'text', role: 'target', labwareLabel: true });
    expect(questions[6]?.cllDecision?.group).toBe('cells');
    const revised = await reviseDesign(draft.cllDesign!, [
      { requestId: questions[1]!.id, value: 'Plate "A"' },
      { requestId: questions[2]!.id, value: 'invalid' },
    ]);
    expect(revised.cllDesign?.source).toContain(
      'BIND hepg2_cayman_serial_dilution.target_plate = ' + JSON.stringify('Plate "A"') + ';',
    );
    expect(revised.clarificationRequests?.some((q) => q.cllDecision?.field === 'target_plate')).toBe(false);
    expect(
      revised.clarificationRequests?.find((q) => q.cllDecision?.field === 'factor')?.cllDecision?.error,
    ).toContain('greater than one');
    expect(revised.cllDesign?.form).toEqual(draft.cllDesign?.form);
  },
);
