import { normalizeChemicalName } from '../normalization/chemSymbolNormalization.js';

export interface CaymanPlateEntry {
  plateNumber: number;
  well: string;
  rawContents: string;
  normalizedContents: string;
  itemNumber?: string;
  pageNumber: number;
  rowNumber: number;
  unused: boolean;
  normalizationChanges: string[];
}

const ROW_PATTERN = /^\s*(\d+)\s+([A-H](?:[1-9]|1[0-2]))\s+(.*)$/;
const ITEM_NUMBER_PATTERN = /^(.*?)(?:\s{2,}|\s+)(\d{5,8})\s*$/;

function ignoreLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  return [
    /^PRODUCT INFORMATION/,
    /^\*The item formulation/,
    /^Plate\s+Well\s+Contents/,
    /^Item No\./,
    /^Panels are routinely/,
    /^Page \d+ of \d+/,
    /^(WARNING|SAFETY DATA|WARRANTY AND LIMITATION OF REMEDY)/,
    /^CAYMAN CHEMICAL/,
    /^ANN ARBOR, MI/,
    /^(PHONE:|FAX:|CUSTSERV@|WWW\.CAYMANCHEM\.COM)/,
    /^Copyright Cayman Chemical Company/,
    /^1180 EAST ELLSWORTH RD/,
    /^THIS PRODUCT IS FOR RESEARCH ONLY/,
  ].some((pattern) => pattern.test(trimmed));
}

function finalizeEntry(current: {
  plateNumber: number;
  well: string;
  itemNumber?: string;
  pageNumber: number;
  rowNumber: number;
  parts: string[];
} | null, into: CaymanPlateEntry[]): void {
  if (!current) return;
  const rawContents = current.parts.join(' ').replace(/\s+/g, ' ').trim();
  const normalization = normalizeChemicalName(rawContents);
  into.push({
    plateNumber: current.plateNumber,
    well: current.well,
    rawContents,
    normalizedContents: normalization.normalized,
    pageNumber: current.pageNumber,
    rowNumber: current.rowNumber,
    unused: /^unused$/i.test(normalization.normalized),
    normalizationChanges: normalization.changed ? normalization.changes : [],
    ...(current.itemNumber ? { itemNumber: current.itemNumber } : {}),
  });
}

function appendContinuation(current: {
  itemNumber?: string;
  parts: string[];
}, line: string): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  const match = trimmed.match(ITEM_NUMBER_PATTERN);
  if (match && !current.itemNumber) {
    current.parts.push((match[1] || '').trim());
    const nextItemNumber = match[2];
    if (nextItemNumber) current.itemNumber = nextItemNumber;
    return;
  }
  current.parts.push(trimmed);
}

export function parseCaymanRows(pages: Array<{pageNumber: number; text: string}>): CaymanPlateEntry[] {
  const entries: CaymanPlateEntry[] = [];

  for (const page of pages) {
    const lines = page.text.split(/\r?\n/);
    let rowNumber = 0;
    let current: {
      plateNumber: number;
      well: string;
      itemNumber?: string;
      pageNumber: number;
      rowNumber: number;
      parts: string[];
    } | null = null;

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line.trim()) {
        finalizeEntry(current, entries);
        current = null;
        continue;
      }
      if (ignoreLine(line)) continue;
      const match = line.match(ROW_PATTERN);
      if (match) {
        finalizeEntry(current, entries);
        rowNumber += 1;
        const rest = (match[3] || '').trim();
        const itemMatch = rest.match(ITEM_NUMBER_PATTERN);
        current = {
          plateNumber: Number(match[1] || '0'),
          well: match[2] || '',
          pageNumber: page.pageNumber,
          rowNumber,
          parts: [itemMatch ? (itemMatch[1] || '').trim() : rest],
          ...(itemMatch?.[2] ? { itemNumber: itemMatch[2] } : {}),
        };
        continue;
      }
      if (current) appendContinuation(current, line);
    }

    finalizeEntry(current, entries);
  }

  return entries;
}
