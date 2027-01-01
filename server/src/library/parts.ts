import { contentHash, object } from '../revisions/RecordRevisionService.js';
export interface Part {
  id: string;
  kind: 'figure' | 'table' | 'section';
  label: string;
  page: number;
  line: number;
  caption: string;
  anchorId?: string;
  method: 'layout' | 'selection';
  quote: string;
  rows?: string[][];
  footnotes?: string[];
  rect?: { x: number; y: number; width: number; height: number };
  references?: { page: number; line: number; text: string }[];
}
const caption = /^\s*((?:fig(?:ure)?\.?|table)\s+(?:S?\d+[a-z]?|[IVX]+))(?=\s|[.:|–—-]|$)/i;
const heading =
  /^\s*(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|summary|introduction|background|materials and methods|methods|results(?: and discussion)?|discussion|conclusions?|references|acknowledg(?:e)?ments|supplementary (?:materials?|information))\s*$/i;
const cells = (s: string) =>
  s
    .trim()
    .split(/\t+| {2,}|\s*\|\s*/)
    .filter(Boolean);
const mentions = /\b(fig(?:ure)?\.?|table)\s+(S?\d+[a-z]?|[IVX]+)\b/gi;
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/^fig(?:ure)?\.?/, 'figure')
    .replace(/\s/g, '');
// Layout candidates are reproducible from the pinned text. Never invent pixels, missing cells or units.
export function extractParts(
  version: string,
  pages: { pageNumber: number; text: string }[],
  selections: unknown[] = [],
) {
  const parts: Part[] = [];
  const refs = new Map<string, NonNullable<Part['references']>>();
  function add(value: Omit<Part, 'id'>) {
    parts.push({
      ...value,
      id:
        'PART-' +
        contentHash([
          version,
          value.kind,
          value.page,
          value.line,
          value.label,
          value.rect,
          value.anchorId,
        ]).slice(0, 24),
    });
  }
  for (const { pageNumber: page, text } of pages) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]!,
        line = i + 1;
      const hit = caption.exec(raw);
      if (!hit) {
        if (heading.test(raw))
          add({
            page,
            line,
            kind: 'section',
            method: 'layout',
            label: raw.trim(),
            caption: raw.trim(),
            quote: raw,
          });
        for (const m of raw.matchAll(mentions)) {
          const k = normalize(m[0]),
            a = refs.get(k) ?? [];
          if (a.length < 10) a.push({ page, line, text: raw.trim().slice(0, 500) });
          refs.set(k, a);
        }
        continue;
      }
      const label = hit[1]!,
        kind = /^table/i.test(label) ? 'table' : 'figure';
      if (
        /^\s+(?:shows?|demonstrates?|illustrates?|presents?|lists?|reports?|summarizes?)\b/i.test(
          raw.slice(hit[0].length),
        )
      )
        continue;
      let j = i + 1;
      while (
        j < Math.min(lines.length, i + 5) &&
        lines[j]!.trim() &&
        !caption.test(lines[j]!) &&
        !heading.test(lines[j]!) &&
        cells(lines[j]!).length === 1 &&
        !/[.!?]\s*$/.test(lines[j - 1]!)
      )
        j++;
      const quote = lines.slice(i, j).join('\n');
      const value: Omit<Part, 'id'> = {
        page,
        line,
        kind,
        label,
        method: 'layout',
        quote,
        caption: quote.trim().replace(/\s+/g, ' '),
      };
      if (kind === 'table') {
        const rows: string[][] = [],
          footnotes: string[] = [];
        while (j < lines.length && !lines[j]!.trim()) j++;
        for (; j < lines.length && j - i < 300; j++) {
          const s = lines[j]!;
          if (caption.test(s) || heading.test(s)) break;
          if (/^\s*(?:[*†‡]|notes?\b|source:)/i.test(s)) {
            footnotes.push(s.trim());
            continue;
          }
          const row = cells(s);
          if (row.length < 2 || row.length > 60) break;
          rows.push(row);
        }
        if (rows.length >= 2) value.rows = rows;
        if (footnotes.length) value.footnotes = footnotes;
      }
      add(value);
    }
  }
  for (const s of selections) {
    const r = object(s),
      f = object(r.figure);
    if (!f.label || !pages.some((p) => p.pageNumber === f.page)) continue;
    const { x, y, width, height } = f;
    add({
      page: Number(f.page),
      line: Number(object(r.text).firstLine),
      kind: 'figure',
      label: String(f.label),
      anchorId: String(r.id),
      caption: String(r.quote),
      quote: String(r.quote),
      method: 'selection',
      rect: { x: Number(x), y: Number(y), width: Number(width), height: Number(height) },
    });
  }
  for (const p of parts) {
    const matches = refs.get(normalize(p.label));
    if (matches) p.references = matches;
  }
  return parts.sort((a, b) => a.page - b.page || a.line - b.line);
}
