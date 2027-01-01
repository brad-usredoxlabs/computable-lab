import { describe, it, expect } from 'vitest';
import { buildShorthandPrompt } from './systemPrompt.js';
import type { EditorContext } from './types.js';

const baseContext = (): EditorContext => ({
  labwares: [],
  eventSummary: 'No events yet.',
  vocabPackId: 'general',
  availableVerbs: [],
});

const reviewContext = (): EditorContext => ({
  ...baseContext(),
  attachedProtocol: {
    recordId: 'XDR-semantic-w29demo0001',
    sha: 'xdr-sha-1',
    steps: [
      { ordinal: 1, stepId: 'step-lyse', kind: 'other', label: 'Lyse samples' },
      { ordinal: 2, stepId: 'step-wash', kind: 'wash', label: 'Wash beads' },
    ],
  },
});

describe("protocol review context", () => {
  it('with an attached protocol renders the ATTACHED PROTOCOL block with every citable stepId', () => {
    const prompt = buildShorthandPrompt(reviewContext());
    expect(prompt).toContain('ATTACHED PROTOCOL (ground truth for protocol_edit):');
    expect(prompt).toContain('XDR-semantic-w29demo0001');
    expect(prompt).toContain('xdr-sha-1');
    expect(prompt).toContain('step-lyse');
    expect(prompt).toContain('step-wash');
    expect(prompt).toContain('Lyse samples');
    expect(prompt).toContain('Wash beads');
  });

  it('omits private steps without an attachment',()=>{expect(buildShorthandPrompt(baseContext())).not.toContain('step-lyse')});
});
