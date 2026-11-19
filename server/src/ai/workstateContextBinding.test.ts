import { expect, it } from 'vitest';
import { bindWorkstateContext, workstateBindingTargets } from './workstateComposeRules.js';
it('captures declared native scope without inference, mutation or rebinding to newer context', () => {
  const proposal = { operation: 'compose-workstate', tabs: [{ surface: 'run-design', target: { recordId: 'RUN-origin' } }] };
  const scope = { runId: 'RUN-origin', savedReviewId: 'DRAFT-accepted', attach: true };
  const context = { workstateBindings: { protocolHandoff: scope } };
  const bound = bindWorkstateContext('ingestion', proposal, context);
  expect(bound.protocolHandoff).toEqual(scope);
  expect(proposal).not.toHaveProperty('protocolHandoff');
  scope.savedReviewId = 'DRAFT-newer';
  expect(bound.protocolHandoff).toMatchObject({ savedReviewId: 'DRAFT-accepted' });
  expect(bindWorkstateContext('run-workspace', proposal, context)).toEqual(proposal);
  expect(workstateBindingTargets('protocolHandoff', 'run-design')).toBe(true);
  expect(workstateBindingTargets('protocolHandoff', 'protocol-workbench')).toBe(false);
});
