import { it, expect } from 'vitest';
import { extractParts } from './parts.js';
it('preserves reported strings, caption line breaks, references, location and revision identity', () => {
  const pages = [
    {
      pageNumber: 1,
      text: 'Results\nSee Fig. 2.\nTable 1. Concentration\nby sample.\nName    Value (mg)\nX      <0.2\nY      1 ± 0.4\n* preliminary\n\nFigure 2. Summary.',
    },
  ];
  const a = extractParts('v1', pages);
  expect(a).toMatchObject([
    { kind: 'section' },
    {
      kind: 'table',
      line: 3,
      quote: 'Table 1. Concentration\nby sample.',
      rows: [
        ['Name', 'Value (mg)'],
        ['X', '<0.2'],
        ['Y', '1 ± 0.4'],
      ],
      footnotes: ['* preliminary'],
    },
    { kind: 'figure', references: [{ page: 1, line: 2 }] },
  ]);
  expect(extractParts('v2', pages)[1]?.id).not.toEqual(a[1]?.id);
  expect(extractParts('v1', pages)).toEqual(a);
});
it('keeps reviewed panels separate and does not invent cells', () => {
  const parts = extractParts(
    'v1',
    [{ pageNumber: 2, text: 'Figure 1 shows a comparison.\nTable 2. Unreadable.' }],
    [
      {
        text: { firstLine: 1 },
        quote: 'Quote',
        figure: { label: 'Panel A', page: 2, x: 0, y: 0, width: 1, height: 1 },
      },
    ],
  );
  expect(parts).toHaveLength(2);
  expect(parts[0]?.rect?.height).toBe(1);
  expect(parts[1]?.rows).toBeUndefined();
});
