import { it, expect } from 'vitest';
import { bindDecisions, taskFacts } from './TaskFacts.js';
import type { RuntimeTask } from './types.js';

it('retains earlier confirmations beyond the recent window and invalidates the draft on explicit correction', () => {
  const task = {
    prompt: 'Original',
    chatTurn: {
      messageId: 'start',
      sources: [],
      phase: 'responded',
      delivery: {
        result: {
          shorthand: 'draft',
          clarificationRequests: [
            { id: 'width', prompt: 'Width?', clarifyControl: { kind: 'quantity', unit: 'mm', value: 42 } },
          ],
        },
      },
    },
    turns: Array.from({ length: 20 }, (_, i) => ({
      messageId: 'discussion-' + i,
      sources: [],
      mode: 'dialogue',
      phase: 'responded',
    })),
  } as unknown as RuntimeTask;
  expect(taskFacts(task).confirmed.size).toBe(0);
  const answer = bindDecisions(task, 2, [{ requestId: 'width', value: '17' }]);
  task.turns!.unshift({ ...task.turns![0]!, messageId: 'answer', ...answer });
  expect(taskFacts(task).confirmed.get('width')).toMatchObject({
    value: '17',
    basis: { unit: 'mm', draftTurn: 'start' },
  });
  const correction = bindDecisions(task, 45, [{ requestId: 'width', supersedes: 'answer', value: '20' }]);
  task.turns!.push({ ...task.turns![0]!, messageId: 'new', ...correction });
  expect(taskFacts(task).draft).toBeUndefined();
  expect(taskFacts(task).answerTurns).toEqual([[{ requestId: 'width', question: 'Width?', value: '20' }]]);
  expect(() => bindDecisions(task, 47, [{ requestId: 'width', supersedes: 'answer', value: '21' }])).toThrow(
    /changed/,
  );
});
