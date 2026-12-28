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
    expect.arrayContaining(['source_column', 'targetFormat', 'finalWellVolumeUl']),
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
    'finalWellVolumeUl',
    'milestone',
    'points',
    'source_column',
    'targetFormat',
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
    finalWellVolumeUl: '100 µL',
    source_column: '1',
    targetFormat: '96-well',
    milestone: 'review',
  };
  const answers = draft.clarificationRequests!.map((q) => ({
    requestId: q.id,
    value: values[q.cllDecision!.field]!,
  }));
  const result = await reviseDesign(draft.cllDesign!, answers.reverse());
  expect(result.cllDesign?.source.startsWith(original)).toBe(true);
  expect(result.cllDesign?.bindings).toHaveLength(6);
  expect(result.cllDesign?.source).toContain('BIND screening.factor = 10;');
  expect(result.cllDesign?.source).toContain('BIND screening.finalWellVolumeUl = 100[uL];');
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
    answer('finalWellVolumeUl', '3; OPEN plate_layout;'),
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
  expect(q('targetFormat').prompt).toBe(
    'What plate format should receive the dilution series from Cayman Natural Compounds Library?',
  );
  expect(q('targetFormat').cllDecision?.existingTarget).toEqual({ slot: 'destination', expected: 'labware' });
  expect(q('length').prompt).toContain('How many points');
  expect(q('when').prompt).toBe('When should each well contain 30,000 HepG2 cells?');
  expect(q('when').cllDecision?.suggestions).toContain('At compound addition');
  const revised = await reviseDesign(draft.cllDesign!, [
    { requestId: q('when').id, value: 'At review' },
    { requestId: q('finalWellVolumeUl').id, value: '12 µL' },
  ]);
  expect(revised.cllDesign?.source).toContain('BIND screen.when = milestone("At review");');
  expect(revised.cllDesign?.source).toContain('BIND screen.finalWellVolumeUl = 12[uL];');
  expect(revised.clarificationRequests?.some((r) => r.prompt === q('targetFormat').prompt)).toBe(true);
});

it('uses bound labels, keeps shared milestone requirements together and never guesses cell identity', async () => {
  const result = await cllChat(`/cll source DESIGN screen USING serial_dilution
 FROM column_of(library(?collection),?column) ON ?plate
 REQUIRE EACH w IN wells(?plate) SATISFIES cell_count(w,"Line A cells")=1200 AT ?time
 REQUIRE EACH w IN wells(?plate) SATISFIES cell_count(w,"Line B")=400 AT ?time;
 BIND screen.collection="Collection B";`);
  const prompts = result.clarificationRequests!.map((q) => q.prompt);
  expect(prompts.some((p) => p.includes('Which column of Collection B'))).toBe(true);
  expect(prompts.filter((p) => p.startsWith('When should each well'))).toEqual([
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
      'Destination plate format',
      'Dilution factor',
      'Dilution points',
      'Final well volume (µL)',
      'When should each well contain 30,000 HepG2 cells?',
    ]);
    expect(questions[1]?.cllDecision).toMatchObject({
      expected: 'text',
      role: 'targetFormat',
      existingTarget: { slot: 'target_plate', expected: 'text' },
    });
    expect(questions[5]?.cllDecision?.group).toBe('cells');
    const revised = await reviseDesign(draft.cllDesign!, [
      { requestId: questions[1]!.id, value: 'Existing plate: Plate "A"' },
      { requestId: questions[2]!.id, value: 'invalid' },
    ]);
    expect(revised.cllDesign?.source).toContain(
      'BIND hepg2_cayman_serial_dilution.target_plate = ' + JSON.stringify('Plate "A"') + ';',
    );
    expect(revised.clarificationRequests?.some((q) => q.cllDecision?.field === 'targetFormat')).toBe(false);
    expect(
      revised.clarificationRequests?.find((q) => q.cllDecision?.field === 'factor')?.cllDecision?.error,
    ).toContain('greater than one');
    expect(revised.cllDesign?.form).toEqual(draft.cllDesign?.form);
  },
);

it('keeps format and final volume independent from identity, transfer and deferred replicates', async () => {
  const { reviseDesign } = await import('./chat.js');
  const draft = await cllChat(
    '/cll source DESIGN draft USING serial_dilution ON ?plate WITH factor=?scale, points=?n, volumeUl=?transfer, replicates=?copies;',
  );
  const answer = (field: string, value: string) => ({
    requestId: draft.clarificationRequests!.find((q) => q.cllDecision?.field === field)!.id,
    value,
  });
  const partial = await reviseDesign(draft.cllDesign!, [
    answer('targetFormat', '384-well'),
    answer('finalWellVolumeUl', '0'),
  ]);
  expect(partial.cllDesign?.source).toContain('BIND draft.targetFormat = "384-well";');
  expect(partial.cllDesign?.bindings.map((b) => b.slot)).toEqual(['targetFormat']);
  expect(partial.cllDesign?.decisions.map((d) => d.field)).toEqual(['scale', 'n', 'finalWellVolumeUl']);
  expect(partial.clarificationRequests?.at(-1)?.cllDecision?.error).toContain('positive volume');
  expect(partial.cllDesign?.diagnostics.map((d) => d.slot)).toEqual(
    expect.arrayContaining(['target', 'transfer', 'copies']),
  );
  const existing = await reviseDesign(draft.cllDesign!, [
    answer('targetFormat', 'Existing plate: Study plate'),
  ]);
  expect(existing.cllDesign?.source).toContain('BIND draft.plate = labware("Study plate");');
  expect(existing.cllDesign?.decisions.some((d) => d.field === 'targetFormat')).toBe(false);
  expect(existing.cllDesign?.applied).toBe(false);
});

it('respects authored design input aliases and explicit transfer values without reinterpreting them', async () => {
  const { reviseDesign } = await import('./chat.js');
  const draft = await cllChat(
    '/cll source DESIGN draft USING serial_dilution ON ?plate WITH factor=2, points=4, targetFormat=?style, finalWellVolumeUl=?endVolume, volumeUl=?amount;',
  );
  expect(draft.clarificationRequests?.map((q) => q.cllDecision?.field)).toEqual(['style', 'endVolume']);
  const result = await reviseDesign(
    draft.cllDesign!,
    draft.clarificationRequests!.map((q) => ({
      requestId: q.id,
      value: q.cllDecision?.field === 'style' ? 'Custom' : '25',
    })),
  );
  expect(result.cllDesign?.source).toContain('BIND draft.endVolume = 25[uL];');
  expect(result.clarificationRequests).toBeUndefined();
  const direct = await cllChat(
    '/cll source DESIGN draft USING serial_dilution ON labware("Plate A") WITH factor=2, points=4, volumeUl=10[uL];',
  );
  expect(direct.success).toBe(true);
  expect(direct.clarificationRequests).toBeUndefined();
});

it('computes the retained-volume transfer from aliased answers without adding a BIND', async () => {
  const { reviseDesign } = await import('./chat.js');
  const draft = await cllChat(
    `/cll source DESIGN d USING serial_dilution FROM column_of(library("cayman natural compounds"), ?source_column)
      ON ?target_plate WITH direction=left_to_right, environment=manual_bench, operator=biologist,
      instrument=pipette(channels=8), medium=material("RPMI"), factor=?dilution_factor, points=?num_points,
      volumeUl=?volume_per_well, finalWellVolumeUl=?final_well_volume, targetFormat=?target_format
      REQUIRE EACH well IN wells(?target_plate) SATISFIES cell_count(well,"HepG2")=30000 AT ?seeding_milestone;`,
  );
  const answers: Record<string, string> = {
    source_column: '1',
    dilution_factor: '10',
    num_points: '8',
    final_well_volume: '100',
    target_format: '96-well',
    seeding_milestone: 'At initial seeding',
  };
  const result = await reviseDesign(
    draft.cllDesign!,
    draft.clarificationRequests!.map((q) => ({
      requestId: q.id,
      value: answers[q.cllDecision!.field]!,
    })),
  );
  const design = result.cllDesign!;
  expect(design.decisions).toEqual([]);
  expect(design.bindings).toHaveLength(6);
  expect(design.review.readiness).toEqual({
    planning: true,
    layout: true,
    simulation: false,
    execution: false,
  });
  expect(design.review.layout).toEqual({
    rows: 8,
    columns: 12,
    points: 8,
    lanes: 8,
    direction: 'left_to_right',
    sourceColumn: '1',
    replicates: null,
    pointColumns: [1, 2, 3, 4, 5, 6, 7, 8],
  });
  expect(design.review.stageBlockers.layout).toEqual([]);
  expect(design.review.stageBlockers.execution).toContain('biologist-approval');
  expect(design.review.derivations).toMatchObject([
    {
      field: 'volumeUl',
      slot: 'volume_per_well',
      unit: 'uL',
      inputs: [{ slot: 'final_well_volume' }, { slot: 'dilution_factor' }],
      result: { numerator: '100', denominator: '9', display: '100/9 (≈ 11.111)' },
    },
  ]);
  expect(design.diagnostics.some((d) => d.slot === 'volume_per_well')).toBe(false);
  expect(
    design.review.changes
      .slice(1)
      .filter((c) => 'invalidates' in c && c.invalidates.includes('d.field.volumeUl'))
      .map((c) => 'field' in c && c.field),
  ).toEqual(['dilution_factor', 'final_well_volume']);
  expect(design.review.readiness.simulation).toBe(false);
  expect(result.notes.join(' ')).toContain('100 µL ÷ (10 − 1)');
});

it.each(['ON ?dest', 'ON labware(?label)', ''])(
  'provisions a local destination for %s without an inventory record',
  async (target) => {
    const draft = await cllChat(
      '/cll source DESIGN d USING serial_dilution ' +
        target +
        ' WITH points=8, factor=10, finalWellVolumeUl=100[uL], targetFormat="96-well";',
    );
    expect(draft.cllDesign?.review.resources).toMatchObject([
      { id: 'd.target', status: 'hypothetical', format: '96-well', grid: { rows: 8, columns: 12 } },
    ]);
    expect(draft.cllDesign?.diagnostics.filter((d) => d.code === 'CLL_DECISION')).toEqual([]);
    expect(draft.cllDesign?.review.dependencies).toContainEqual(
      expect.objectContaining({ classification: 'hypothetical-resource', field: 'target' }),
    );
    expect(draft.cllDesign?.review.readiness.simulation).toBe(false);
    expect(draft.cllDesign?.bindings).toEqual([]);
  },
);

it.each([
  ['transfer', 'target'],
  ['seed', 'labware'],
])('projects %s questions, units and an empty plate from its own contract', async (operation, field) => {
  const { reviseDesign } = await import('./chat.js');
  const draft = await cllChat(
    '/cll source DESIGN demo USING ' + operation + ' WITH ' + field + '=?destination, volumeUl=?amount;',
  );
  expect(draft.cllDesign?.decisions.map((d) => d.field)).toEqual(['targetFormat', 'amount']);
  const [format, amount] = draft.clarificationRequests!;
  expect(format?.cllDecision).toMatchObject({
    existingTarget: { slot: 'destination' },
    suggestions: ['96-well', '384-well'],
  });
  expect(amount?.prompt).toContain('µL');
  const result = await reviseDesign(draft.cllDesign!, [
    { requestId: format!.id, value: '96-well' },
    { requestId: amount!.id, value: '25 µL' },
  ]);
  expect(result.cllDesign?.bindings[1]?.value).toMatchObject({ kind: 'quantity', unit: 'uL', value: '25' });
  expect(result.cllDesign?.review.resources[0]).toMatchObject({
    field,
    slot: 'destination',
    status: 'hypothetical',
  });
  expect(result.cllDesign?.review.layout).toEqual({ kind: 'plate', rows: 8, columns: 12 });
  expect(result.cllDesign?.review.readiness).toMatchObject({
    layout: true,
    simulation: false,
    execution: false,
  });
  expect(result.clarificationRequests).toBeUndefined();
});
it('keeps read labware as an input and refuses incorrect volume units in transfer designs', async () => {
  const draft = await cllChat('/cll source DESIGN d USING read WITH labware=?plate;');
  expect(draft.cllDesign?.decisions.map((d) => d.field)).toEqual(['plate']);
  expect(draft.cllDesign?.review.resources).toEqual([]);
  const bad = await cllChat('/cll source DESIGN d USING transfer WITH volumeUl=5[mL];');
  expect(bad.cllDesign?.review.readiness.planning).toBe(false);
});

it('recognizes published layout operations without treating unrelated project edits as plate requests', async () => {
  const { mentionsLayoutOperation } = await import('./chat.js');
  expect(mentionsLayoutOperation('Do a serial dilution ?\nHere are the assumptions')).toBe(true);
  expect(mentionsLayoutOperation('Design serial-dilutions')).toBe(true);
  expect(mentionsLayoutOperation('Transfer between plates')).toBe(true);
  expect(mentionsLayoutOperation('Transfer my project to another team')).toBe(false);
  expect(mentionsLayoutOperation('Review our project hypothesis')).toBe(false);
});

it('allows one revision-bound edit proposal without conferring approval or retirement authority', async () => {
  const { modelProposal } = await import('./chat.js');
  const cll = 'UPDATE experiment @"EXP-example" EXPECT REVISION "rev" SET title = "Revised";';
  expect((await modelProposal({ cll })).success).toBe(true);
  expect((await modelProposal({ cll: cll + cll })).success).toBe(false);
  expect((await modelProposal({ cll, approve: true })).success).toBe(false);
  expect((await modelProposal({ cll: 'RETIRE equipment @"EQP-test" EXPECT REVISION "rev";' })).success).toBe(false);
});
