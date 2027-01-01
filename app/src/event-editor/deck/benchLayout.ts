type Tile = { id: string; left: number; top: number; w: number; h: number };

// Screen coordinates only. Reserve unobstructed anchors before finding space
// for overlaps so that one displaced label never causes a chain of moves.
export function separateTiles(tiles: Tile[], width: number, height: number) {
  const occupied: Tile[] = [];
  const collisions: Tile[] = [];
  const offsets = new Map<string, { left: number; top: number }>();
  const fits = (t: Tile) =>
    occupied.every(
      (o) => t.left >= o.left + o.w || t.top >= o.top + o.h || t.left + t.w <= o.left || t.top + t.h <= o.top,
    );
  for (const t of tiles) (fits(t) ? occupied : collisions).push(t);
  for (const t of collisions) {
    const xs = new Set([t.left, 0, ...occupied.flatMap((o) => [o.left + o.w + 8, o.left - t.w - 8])]);
    const ys = new Set([t.top, 0, ...occupied.flatMap((o) => [o.top + o.h + 8, o.top - t.h - 8])]);
    let best: Tile | undefined;
    let distance = Infinity;
    for (const left of xs)
      for (const top of ys) {
        if (left < 0 || top < 0 || left + t.w > width || top + t.h > height) continue;
        const d = (left - t.left) ** 2 + (top - t.top) ** 2;
        if (d >= distance || !fits({ ...t, left, top })) continue;
        best = { ...t, left, top };
        distance = d;
      }
    occupied.push(best ?? t);
    if (best) offsets.set(t.id, { left: best.left, top: best.top });
  }
  return offsets;
}
