import { execFileSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { resolve } from 'node:path';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { it, expect, afterEach, vi } from 'vitest';
import { coordinates, parseReport, ReportView } from './CllInspector';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('locates a CLI obligation after Unicode and CRLF and rejects edited sources and mixed revisions', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const input = '-- β 🧪\r\nDESIGN d USING read(labware = @assay_plate);';
  const json = execFileSync(
    resolve('../scripts/cll'),
    ['explain', 'intent', '--fixture', '--format', 'json', '--include-source', '-'],
    { input, encoding: 'utf8' },
  );
  const report = await parseReport(json);
  expect(report.verified).toBe(true);
  render(<ReportView report={report} />);
  fireEvent.click(screen.getByText(/Result/));
  fireEvent.click(screen.getByText(/entries/));
  fireEvent.click(screen.getAllByText('Locate')[0]);
  expect(screen.getByText('Line 2, column 1')).toBeTruthy();
  expect(document.querySelector('mark')?.textContent).toBe(input.split('\n')[1]);
  const changed = JSON.parse(json);
  changed.document.source += ' ';
  await expect(parseReport(JSON.stringify(changed))).rejects.toThrow(/does not match/);
  changed.results[0].revision = 'another';
  await expect(parseReport(JSON.stringify(changed))).rejects.toThrow(/mixed/);
});
it('refuses split UTF-8, out of range offsets and unsupported versions', async () => {
  expect(() => coordinates('β', { start: 1, end: 2 })).toThrow();
  expect(() => coordinates('β', { start: 0, end: 3 })).toThrow();
  await expect(parseReport('{"version":"2"}')).rejects.toThrow();
});
