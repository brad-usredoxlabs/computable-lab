import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface PdfPageText {
  pageNumber: number;
  text: string;
}

export interface PdfExtractionResult {
  pages: PdfPageText[];
  sha256: string;
}

/** Include empty pages so the shared document intake can OCR each gap in place. */
export async function readPdfLayoutPages(filePath: string): Promise<PdfPageText[]> {
  const { stdout } = await execFileAsync('pdftotext', ['-layout', filePath, '-'], {maxBuffer: 16 * 1024 * 1024});
  const pages = stdout.split('\f');
  if (pages.at(-1) === '') pages.pop();
  return pages.map((text,index) => ({pageNumber: index + 1, text: text.trimEnd()}));
}

export async function extractPdfLayoutText(buffer: Buffer, fileName = 'document.pdf'): Promise<PdfExtractionResult> {
  const tempDir = await mkdtemp(join(tmpdir(), 'cl-ingestion-pdf-'));
  const tempFile = join(tempDir, fileName);
  try {
    await writeFile(tempFile, buffer);
    const pages = (await readPdfLayoutPages(tempFile)).filter(page => page.text.trim().length > 0);
    return {
      pages,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
