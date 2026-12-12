/**
 * Route generation counter — bumped synchronously whenever a surface-driven
 * navigation happens (a workspace tab click / keyboard activation).
 *
 * Why this exists: an async response that triggers a follow-up navigation
 * (e.g. PaperIntake's interactions/start → AgentTaskProvider.adopt projection
 * navigation) can race a user's tab switch. The response handler runs BEFORE
 * React re-renders the outgoing surface with the new location, so neither the
 * component's `live` flag nor an effect-level route guard can cancel it in
 * time — the stale navigate() then overwrites the user's navigation (the
 * review round 3 pull-back: clicking the GC tab landed the scientist back on
 * the paper route with the GC view never painting).
 *
 * Surfaces that fire async navigation snapshot this counter before their
 * await and re-check it after: if it advanced, the user navigated elsewhere
 * in the meantime and the follow-up navigation must not fire. A plain
 * counter is enough — nothing needs to know WHICH navigation happened.
 */
let generation = 0

/** Call synchronously in the navigation's event handler, before navigate(). */
export function bumpRouteGeneration(): void {
  generation += 1
}

/** Snapshot before an await; compare after it to detect an intervening navigation. */
export function getRouteGeneration(): number {
  return generation
}