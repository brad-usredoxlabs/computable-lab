import { clean } from './client.js';
export const key = 'pi-lab-proposal';
// Keep only the latest disposition per request on the active Pi branch.
export function proposals(ctx, lab) {
  const records = new Map();
  for (const e of ctx.sessionManager.getBranch()) {
    const p = e.data;
    if (e.type !== 'custom' || e.customType !== key || p?.workspace !== lab.workspace) continue;
    for (const item of p.batch ?? [p]) {
      if (item.workspace === lab.workspace)
        records.set(item.requestKey, { ...records.get(item.requestKey), ...item });
    }
  }
  return records;
}
export async function queueProposals(pi, ctx, lab, args, signal) {
  const records = proposals(ctx, lab);
  for (const ref of Object.values(args.dependencies ?? {})) {
    const parent = records.get(ref);
    if (!parent || (parent.closed && !parent.recordId && !parent.reviewId))
      throw Error('Unavailable dependency. Use SHOW PROPOSALS;');
  }
  const { batch, proposal } = await lab.propose(args, signal);
  signal?.throwIfAborted();
  const items = batch ?? [proposal];
  pi.appendEntry(key, items.length === 1 ? items[0] : { workspace: lab.workspace, batch: items });
  const receipts = items.map((p, index) => ({
    number: records.size + index + 1,
    requestKey: p.requestKey,
    operation: p.operation ?? 'INGEST',
    target: p.target ?? 'publication',
    name: p.objective ?? undefined,
    status: p.dependencies ? 'pending dependency' : 'pending',
    dependencies: p.dependencies,
    ...(p.attested ? { requiresPhysicalConfirmation: true } : {}),
    ...(p.paper ? { title: p.paper.title, selection: p.paper.selection } : {}),
  }));
  return {
    applied: false,
    review: '/lab-review',
    queued: items.length,
    ...(items.length === 1 ? receipts[0] : { receipts }),
  };
}
export function proposalRows(ctx, lab) {
  const records = proposals(ctx, lab);
  return [...records.values()].map((p, index) => ({
    number: index + 1,
    requestKey: p.requestKey,
    summary: clean(p.paper?.title || p.source || '').slice(0, 150),
    status: p.closed
      ? (p.status ?? 'unknown')
      : p.decision
        ? p.decision + ' requested, receipt unconfirmed'
        : p.dependencies && Object.values(p.dependencies).some((key) => !records.get(key)?.recordId)
          ? 'waiting for dependencies'
          : 'pending',
    recordId: p.recordId,
    revision: p.savedRevision,
    reviewId: p.reviewId,
    dependencies: p.dependencies,
  }));
}
export function closeProposal(pi, p, receipt) {
  pi.appendEntry(key, {
    workspace: p.workspace,
    requestKey: p.requestKey,
    closed: true,
    status: receipt.status,
    recordId: receipt.recordId ?? receipt.version?.id,
    savedRevision: receipt.revision ?? receipt.version?.revisionRef?.id,
    reviewId: receipt.reviewId,
  });
}
export async function reviewProposal(pi, ctx, lab, show, requestKey = '') {
  const format = (value) => clean(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  if (!ctx.hasUI) throw Error('Review requires an interactive Pi session.');
  const records = proposals(ctx, lab);
  // Number the entire branch in insertion order so closing one row never renumbers another.
  const numbered = [...records.values()].map((p, i) => ({ p, number: i + 1 }));
  const pending = numbered.filter(
    ({ p, number }) =>
      !p.closed &&
      (!requestKey || p.requestKey === requestKey || String(number) === requestKey.replace(/^#/, '')),
  );
  if (!pending.length) return ctx.ui.notify('No matching pending proposal for this workspace.', 'info');
  const items = pending.map(({ p }) => p);
  const names = pending.map(
    ({ p, number }) => number + '. ' + clean(p.paper?.title || p.source).slice(0, 120),
  );
  const selected = items.length === 1 ? names[0] : await ctx.ui.select('Choose a proposal', names);
  let proposal = items[names.indexOf(selected)];
  if (!proposal) return;
  if (proposal.decision && !proposal.paper && lab.reviewStatus) {
    try {
      const receipt = await lab.reviewStatus(proposal.requestKey);
      if (['committed', 'reused', 'discarded'].includes(receipt.status)) {
        closeProposal(pi, proposal, receipt);
        show(receipt);
        return;
      }
      if (receipt.status !== 'pending') throw Error();
    } catch {
      ctx.ui.notify('Decision still unconfirmed. Check the original review before retrying.', 'error');
      return;
    }
  }
  let attempted;
  let preparing = false;
  try {
    if (proposal.gather) {
      const g = proposal.gather;
      const choice = await ctx.ui.select(format(g), ['Keep pending', 'Submit to Gather', 'Discard proposal']);
      if (choice === 'Discard proposal') return closeProposal(pi, proposal, { status: 'dismissed locally' });
      if (choice !== 'Submit to Gather') return;
      const receipt = g.retryId ? await lab.gatherRetry(g.retryId) : await lab.gather(g);
      closeProposal(pi, proposal, { status: 'submitted' });
      show({ ...receipt, status: 'submitted', path: g.retryId ? '/gather' : '/gather?batch=' + receipt.id });
      return;
    }
    if (proposal.paper) {
      const { title, year, selection, pmid, actor } = proposal.paper;
      const approve = 'Save source and retrieve PDF';
      const choice = await ctx.ui.select(format({ title, year, pmid, selection, actor }), [
        'Keep pending',
        approve,
        'Discard proposal',
      ]);
      if (choice !== approve && choice !== 'Discard proposal') return;
      let receipt = { status: 'discarded' };
      if (choice === approve) {
        if (
          !(await ctx.ui.confirm(
            'Save this paper source even if the PDF needs manual upload?',
            format(selection),
          ))
        )
          return;
        attempted = 'approval';
        receipt = await lab.approvePaper(proposal);
        if (receipt.status === 'needs-upload' || receipt.status === 'failed') {
          pi.appendEntry('pi-lab-upload', { workspace: lab.workspace, reviewId: receipt.reviewId });
          receipt.upload = 'Use /lab-pdf followed by the file path to attach a permitted copy.';
        }
        show(receipt);
      }
      closeProposal(pi, proposal, receipt);
      return;
    }
    if (proposal.dependencies) proposal = await lab.resolveDependencies(proposal, records);
    const prompt = proposal.attested
      ? 'I confirm this physical item exists. Prepare review?'
      : 'Prepare this proposal for review?';
    const runReview = requestKey && proposal.openEditor && proposal.target === 'run' && !proposal.attested;
    if (!runReview && !(await ctx.ui.confirm(prompt, format(proposal.source)))) return;
    preparing = true;
    const prepared = await lab.prepare(proposal);
    preparing = false;
    if (process.env.PI_LAB_WEB === '1')
      pi.appendEntry(key, { workspace: lab.workspace, requestKey: proposal.requestKey, prepared: true });
    const choices = ['Keep pending', 'Discard draft'];
    if (prepared.canApprove) choices.push('Approve and save');
    const matches = prepared.duplicates.filter((c) => c.compatible);
    const reuse = matches.map((c) => 'Use existing ' + c.recordId);
    choices.push(...reuse);
    show({
      operation: prepared.operation,
      actor: prepared.actor,
      writes: prepared.writes,
      diff: prepared.diff,
      dependencies: prepared.dependencies,
      duplicates: prepared.duplicates,
      physicalAttestation: prepared.physicalAttestation,
    });
    const choice = await ctx.ui.select('Review the proposed writes above', choices);
    const existing = matches[reuse.indexOf(choice)];
    if (!existing && !['Approve and save', 'Discard draft'].includes(choice)) return;
    const decision = existing ? 'reuse' : choice === 'Approve and save' ? 'approve' : 'discard';
    if (decision === 'approve' && !(await ctx.ui.confirm('Save these changes?', format(prepared.writes))))
      return;
    if (existing && !(await ctx.ui.confirm('Use this existing record?', format(existing)))) return;
    attempted = decision === 'approve' ? 'approval' : decision;
    const receipt = await lab.decide(
      prepared.review,
      decision,
      existing ? { recordId: existing.recordId, revision: existing.revision } : undefined,
    );
    if (receipt.status !== { approve: 'committed', reuse: 'reused', discard: 'discarded' }[decision])
      throw Error('Unconfirmed decision. Check the review before retrying.');
    closeProposal(pi, proposal, receipt);
    show(receipt);
  } catch (error) {
    if (attempted && !proposal.paper && lab.reviewStatus) {
      const receipt = await lab.reviewStatus(proposal.requestKey).catch(() => null);
      if (['committed', 'reused', 'discarded'].includes(receipt?.status)) {
        closeProposal(pi, proposal, receipt);
        show(receipt);
        return;
      }
    }
    ctx.ui.notify(clean(error.message), 'error');
    if (attempted) {
      pi.appendEntry(key, { workspace: lab.workspace, requestKey: proposal.requestKey, decision: attempted });
      return;
    }
    if (
      (proposal.dependencies || preparing) &&
      !proposal.decision &&
      (await ctx.ui.confirm('Remove this unresolved proposal from the local queue?', format(proposal.source)))
    )
      closeProposal(pi, proposal, { status: 'dismissed locally' });
  }
}
