// Subscribe to the server's terminal batch summary without scheduling model turns.
// Persist only batch IDs so a resumed CLI branch can recheck authorized receipts.
export function gatherTools(pi, lab, delay = 4000) {
  const key = 'pi-lab-gather';
  const web = process.env.PI_LAB_WEB === '1';
  const update = (notice) => {
    if (web && process.connected) process.send({ type: 'gather-watch', pending: watches.size > 0, notice });
  };
  const watches = new Map();
  const submitted = new Set();
  const save = (batch, pending) => pi.appendEntry(key, { workspace: lab.workspace, batch, pending });
  function stop(batch) {
    const watch = watches.get(batch);
    if (!watch) return;
    clearTimeout(watch.timer);
    watch.abort.abort();
    watches.delete(batch);
  }
  function watch(batch) {
    if (!batch || watches.has(batch)) return;
    const state = { abort: new AbortController(), interval: delay, errors: 0 };
    watches.set(batch, state);
    update();
    function schedule() {
      state.timer = setTimeout(check, state.interval);
      state.timer.unref?.();
    }
    async function check() {
      let receipt;
      try {
        receipt = (await lab.gatherStatus(batch, state.abort.signal)).batches.find((b) => b.id === batch);
        if (!receipt) throw Error('Batch unavailable');
        state.errors = 0;
      } catch {
        state.errors++;
      }
      if (watches.get(batch) !== state) return;
      if (!receipt?.summary && state.errors < 4) {
        state.interval = Math.min(30000, state.interval * 1.5);
        schedule();
        return;
      }
      stop(batch);
      save(batch, false);
      const status = receipt?.summary ?? 'Gather status unavailable. Check the batch in Gather.';
      const content = status + ' · /gather?batch=' + batch;
      // Only the server-generated summary goes into chat, never source text or file names.
      update(content);
      pi.sendMessage({ customType: 'pi-lab-gather-result', content, display: !web }, { triggerTurn: false });
    }
    schedule();
  }
  pi.on('session_start', (_event, ctx) => {
    const pending = new Map();
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type === 'custom' && entry.customType === key && entry.data?.workspace === lab.workspace)
        pending.set(entry.data.batch, entry.data.pending);
    }
    for (const [batch, open] of pending) if (open) watch(batch);
  });
  pi.on('session_shutdown', () => {
    for (const batch of watches.keys()) stop(batch);
    submitted.clear();
  });
  pi.on('before_agent_start', () => {
    submitted.clear();
  });
  return async (args, signal) => {
    if (args.batch && submitted.has(args.batch) && watches.has(args.batch) && Object.keys(args).length === 1)
      return {
        batch: args.batch,
        status: 'queued',
        message: 'A completion notice is scheduled without polling.',
      };
    const result = await lab.gatherAction(args, signal);
    if (result.status === 'queued' && result.batch) {
      submitted.add(result.batch);
      save(result.batch, true);
      watch(result.batch);
      result.message = 'Gather will notify you on completion.';
    }
    return result;
  };
}
