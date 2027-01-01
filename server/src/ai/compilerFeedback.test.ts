import { it, expect } from 'vitest';
import { reconcileProposal } from './compilerFeedback.js';
import { parseShorthandForChat } from './shorthandChat.js';

const draft = parseShorthandForChat(
  JSON.stringify({
    intentId: 'saved',
    actions: [
      { action: 'seed', material: 'HepG2 cells' },
      { action: 'serial_dilution' },
      { action: 'add_material', material: 'other' },
    ],
  }),
);
const statement = 'Each well will have 30,000 HepG2 cells.';
const answer = {
  question: 'What volume per well should the dilution series use (e.g. 100 µL)?',
  value: '47 µL',
};
it('revalidates scoped facts from a saved request and leaves unrelated decisions open', () => {
  const result = reconcileProposal(JSON.parse(JSON.stringify(draft)), [statement], [[answer]]);
  expect(result.diagnostics).toEqual([]);
  expect(result.derived.map((d) => d.path).sort()).toEqual(['/actions/0/count', '/actions/1/volumeUl']);
  const checked = parseShorthandForChat(JSON.stringify(result.proposal));
  expect(checked.actions[0]).toMatchObject({ count: 30000 });
  expect(checked.actions[1]).toMatchObject({ volumeUl: 47 });
  expect(checked.actions[2]).toEqual(draft.actions[2]);
  expect(draft.actions[0]).not.toHaveProperty('count');
  expect(reconcileProposal(draft, [], []).derived).toEqual([]);
});
it('flags contradictory model values and ignores ambiguous, negative or concentration evidence', () => {
  const other = parseShorthandForChat(
    JSON.stringify({
      intentId: 'other',
      actions: [{ action: 'add_material', material: 'blue beads', count: 7 }],
    }),
  );
  expect(reconcileProposal(other, ['Each well contains 45 blue beads.'], []).diagnostics[0]).toContain(
    '/actions/0/count',
  );
  for (const text of [
    'Do not add 45 blue beads per well',
    'Each well contains 45 blue beads/mL',
    'Each well contains 45 blue beads. Each well contains 7 blue beads.',
  ])
    expect(reconcileProposal(other, [text], []).diagnostics).toEqual([]);
  expect(reconcileProposal(draft, [], [[{ ...answer, value: '17' }]]).derived).toEqual([]);
});
