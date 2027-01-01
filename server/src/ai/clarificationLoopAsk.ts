// Historical diagnostics only. A field may remain open across any number of replies.
export type LoopAskCounts = Readonly<Record<string, number>>;

/** Record this turn's asks into the running ledger (the OQ4 N=1 occurrence
 *  counter). Returns a NEW object — the ledger is immutable data on the held
 *  intent, never mutated in place. */
export function clarificationAskCount(
  prior: LoopAskCounts | undefined,
  requestIds: readonly string[],
): Record<string, number> {
  const next: Record<string, number> = { ...(prior ?? {}) };
  for (const requestId of requestIds) {
    next[requestId] = (next[requestId] ?? 0) + 1;
  }
  return next;
}
