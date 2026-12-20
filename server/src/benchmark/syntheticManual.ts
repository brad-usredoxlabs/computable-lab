// Minimal synthetic two-page travel manual with a real text layer. No
// biological content; neutral ferry timetable material only.
const PAGE_A = [
  'Coastal Ferry Timetable - Edition 3 (printed 2026-03)',
  'Departures from Harbour Quay:',
  'Ferry 09:15 to North Pier (express, no vehicles)',
];
const PAGE_B = [
  'Coastal Ferry Timetable - Edition 4 (printed 2026-06)',
  'Route | Departure | Vehicles',
  'North Pier | Ferry 08:45 | yes',
];

function contentStream(lines: string[]): string {
  let s = 'BT /F1 12 Tf 72 720 Td 14 TL\n';
  for (const line of lines) s += `(${line.replace(/([()\\])/g, '\\$1')}) Tj T*\n`;
  return s + 'ET';
}

export function syntheticPdf(): Buffer {
  const c1 = contentStream(PAGE_A);
  const c2 = contentStream(PAGE_B);
  const objs: (string | undefined)[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objs[5] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>';
  objs[6] = `<< /Length ${c1.length} >>\nstream\n${c1}\nendstream`;
  objs[7] = `<< /Length ${c2.length} >>\nstream\n${c2}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++)
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
