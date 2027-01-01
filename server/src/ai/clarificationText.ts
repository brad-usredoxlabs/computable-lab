// Used by the browser for old deliveries and by the controller when restoring
// their question context. Display text carries no binding or authority.
type Question = {
  prompt: string;
  kind: string;
  id?: string;
  absence?: { mention: string };
  protocolFormulationName?: string;
  clarifyControl?: { kind: string; label?: string; calculation?: unknown };
  options?: { label: string }[];
};

export function clarificationText(questions: Question[], content = '') {
  const text = content.trim();
  const generated =
    !text ||
    text === 'The original request is ready for review.' ||
    text === 'The request is ready for review.' ||
    text.startsWith('clarification_loop:') ||
    questions.some((q) => q.prompt === text);
  if (text.startsWith('clarification_loop:')) return 'This draft still has open details. We can come back to them later.';
  if (!generated && !questions.some(q => q.id?.startsWith('answer-question-') && !text.includes(q.prompt))) return text;
  const paragraphs = new Set<string>();
  if (!generated) paragraphs.add(text);
  for (const q of questions) {
    const field = q.clarifyControl;
    if (field?.kind === 'quantity' && field.calculation) {
      paragraphs.add(
        'How should I determine the ' +
          field.label +
          '? If it depends on a measurement, we can leave it pending until execution.',
      );
    } else if (q.absence && !q.protocolFormulationName && !q.options?.length) {
      paragraphs.add(
        'I couldn’t match “' +
          q.absence.mention +
          '” to a saved record. Which ' +
          q.kind.replaceAll('_', ' ') +
          ' did you mean?',
      );
    } else {
      const labels =
        q.options?.map((o) => o.label).filter((label) => label && !q.prompt.includes(label)) ?? [];
      paragraphs.add(
        q.prompt + (labels.length && labels.length <= 5 ? ' The choices are ' + labels.join(', ') + '.' : ''),
      );
    }
  }
  return [...paragraphs].join('\n\n');
}
