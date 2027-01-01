// Deterministic generator for the golden 6-stage lifecycle fixture PDF.
//
// WHY: the continuous lifecycle test (ProtocolFullLifecycle.test.ts) must ingest
// a REAL PDF through the REAL pdftotext seam — never a mocked extractor. The
// fixture bytes are produced here so the test stays reproducible from source.
// The PDF is a minimal single-page uncompressed text document (Base-14
// Helvetica), which poppler's pdftotext -layout reads natively.
//
// usage: node server/src/protocol/fixtures/generate-golden-lifecycle-protocol.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'golden-lifecycle-protocol.pdf');

const LINES = [
  'Golden Lifecycle Protocol',
  '',
  'Objective',
  'Adapt the vendor induction recipe for this laboratory.',
  '',
  'Materials',
  'Vendor test compound, DMSO stock, assay medium',
  '',
  'Equipment',
  'Microplate incubator, plate reader',
  '',
  'Procedure',
  '1. Add 100 uL of test compound to wells A1 and A2.',
  '2. Incubate the plate for 10 minutes at 37 C.',
  '3. Record lot numbers and operator initials on the worksheet.',
  '4. File the completed worksheet in the study binder.',
  '',
  'Notes',
  'Keep a spare aliquot of the compound frozen.',
];

// Build a one-page PDF with a single BT/ET text block, one line per Tj.
const stream = ['BT', '/F1 10 Tf', '12 TL', '50 740 Td',
  ...LINES.map(line => `(${line.replace(/[\\()]/g, ch => '\\' + ch)}) Tj T*`),
  'ET'].join('\n');

const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
];

let pdf = '%PDF-1.4\n';
const offsets = [];
objects.forEach((body, index) => {
  offsets.push(Buffer.byteLength(pdf));
  pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
});
const xref = Buffer.byteLength(pdf);
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

writeFileSync(out, Buffer.from(pdf, 'latin1'));
console.log(`wrote ${out} (${Buffer.byteLength(pdf)} bytes)`);