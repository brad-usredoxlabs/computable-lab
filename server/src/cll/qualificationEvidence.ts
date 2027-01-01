// Test harness only. The qualification runner owns a private, disposable directory.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
export function evidence(
  scenario: 'material' | 'equipment' | 'scope' | 'intake',
  counts: Record<string, number>,
) {
  const dir = process.env.CLL_QUALIFICATION_DIR;
  if (dir) writeFileSync(join(dir, scenario + '.json'), JSON.stringify(counts), { flag: 'wx', mode: 0o600 });
}
