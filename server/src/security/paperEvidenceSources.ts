export function paperEvidenceSources(payload: unknown): string[] {
  const sources = (payload as { sources?: { type?: string; ref?: { type?: string; id?: string } }[] } | null)
    ?.sources;
  if (!Array.isArray(sources)) return [];
  return [
    ...new Set(
      sources.flatMap((s) =>
        s?.type === 'publication' && s.ref?.type === 'paper-source' && typeof s.ref.id === 'string'
          ? [s.ref.id]
          : [],
      ),
    ),
  ];
}
