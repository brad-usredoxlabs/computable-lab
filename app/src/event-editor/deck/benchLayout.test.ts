import { expect, it } from 'vitest';
import { separateTiles } from './benchLayout';

const tile = { id: 'a', left: 0, top: 0, w: 80, h: 80 };
it('moves only the overlap and leaves the saved layout alone', () => {
  const tiles = [tile, { ...tile, id: 'b' }, { ...tile, id: 'c', left: 88 }];
  expect([...separateTiles(tiles, 200, 180)]).toEqual([['b', { left: 0, top: 88 }]]);
  expect(tiles[1]).toMatchObject({ left: 0, top: 0 });
});
it('keeps the original coordinates when there is no room', () => {
  expect(separateTiles([tile, { ...tile, id: 'b' }], 90, 90).size).toBe(0);
});
