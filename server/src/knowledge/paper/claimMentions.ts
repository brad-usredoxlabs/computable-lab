import type { Candidate, Mention } from './claimTypes.js';

// UTF-16 offsets match DOM Range and String.slice. Resolve a surface only when
// it identifies one role in this phrase. Overlapping pool/member spans coexist.
export function claimMentions(text: string, bindings: Candidate['bindings']): Mention[] {
  const terms = bindings.flatMap((binding) => [binding, ...binding.members]);
  const mentions: Mention[] = [];
  for (const t of terms) {
    if (
      !t.surface ||
      terms.some((other) => other.id !== t.id && other.surface.toLowerCase() === t.surface.toLowerCase())
    )
      continue;
    const escaped = t.surface.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('(?<![\\p{L}\\p{N}_])' + escaped + '(?![\\p{L}\\p{N}_])', 'giu');
    for (const match of text.matchAll(pattern)) {
      mentions.push({
        bindingId: t.id,
        start: match.index!,
        end: match.index! + match[0].length,
        text: match[0],
      });
    }
  }
  return mentions.sort((a, b) => a.start - b.start || b.end - a.end);
}
