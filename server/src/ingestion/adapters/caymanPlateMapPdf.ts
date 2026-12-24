import {parseCaymanRows, type CaymanPlateEntry} from './caymanPlateMapRows.js';
export type {CaymanPlateEntry} from './caymanPlateMapRows.js';
import { extractPdfLayoutText, type PdfPageText } from '../pdf/TableExtractionService.js';

export interface CaymanChemicalMetadata {
  normalizedName: string;
  sourceName: string;
  itemNumber?: string;
  definition?: string;
  synonyms?: string[];
  molecularWeight?: { value: number; unit: 'g/mol' };
  chemicalProperties?: {
    molecular_formula?: string;
    cas_number?: string;
    solubility?: string;
  };
}

export interface CaymanPlateExtraction {
  title: string;
  pages: PdfPageText[];
  entries: CaymanPlateEntry[];
  uniquePlateNumbers: number[];
  uniqueMaterialCount: number;
  unusedWellCount: number;
  normalizedSymbolChangeCount: number;
  packageSizes: string[];
  defaultConcentration: { value: number; unit: string; basis: string };
  solvent: string;
  warnings: string[];
  sha256: string;
  materialMetadata?: CaymanChemicalMetadata[];
}

function splitTitle(pages: PdfPageText[]): string {
  for (const page of pages) {
    const lines = page.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const title = lines.find((line) => /Screening Library/i.test(line));
    if (title) return title;
  }
  return 'Cayman screening library';
}

export async function extractCaymanPlateMapPdf(input: {
  contentBase64: string;
  fileName?: string;
}): Promise<CaymanPlateExtraction> {
  const buffer = Buffer.from(input.contentBase64, 'base64');
  const pdf = await extractPdfLayoutText(buffer, input.fileName ?? 'cayman.pdf');
  const entries = parseCaymanRows(pdf.pages);
  const nonUnused = entries.filter((entry) => !entry.unused);
  const uniquePlateNumbers = Array.from(new Set(entries.map((entry) => entry.plateNumber))).sort((a, b) => a - b);
  return {
    title: splitTitle(pdf.pages),
    pages: pdf.pages,
    entries,
    uniquePlateNumbers,
    uniqueMaterialCount: new Set(nonUnused.map((entry) => entry.normalizedContents.toLowerCase())).size,
    unusedWellCount: entries.filter((entry) => entry.unused).length,
    normalizedSymbolChangeCount: entries.filter((entry) => entry.normalizationChanges.length > 0).length,
    packageSizes: ['25 uL', '50 uL'],
    defaultConcentration: { value: 1, unit: 'mM', basis: 'molar' },
    solvent: 'DMSO',
    warnings: [],
    sha256: pdf.sha256,
    materialMetadata: [],
  };
}
