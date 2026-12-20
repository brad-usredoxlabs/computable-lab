import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { extractVendorPdfText } from '../vendor-documents/pdfAcquisition.js';
import { hash, type Doc } from './contract.js';

export async function decode(root: string, temp: string, doc: Doc) {
  const bytes = await readFile(join(root, doc.path));
  if (hash(bytes) !== doc.sha256) throw Error('Source changed during run');
  const result = await extractVendorPdfText({
    workspaceRoot: temp,
    fileName: basename(doc.path),
    contentBase64: bytes.toString('base64'),
  });
  const pages = result.layoutText?.pages;
  if (!pages?.length || result.diagnostics?.some((d) => d.severity === 'error'))
    throw Error('Document decode failed');
  return pages;
}
