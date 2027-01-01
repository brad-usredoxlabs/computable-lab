import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

// A trusted acquisition manifest can establish rights before an upload.
// Labels, DOI prefixes and declarations supplied by the uploader cannot.
const manifest = z.record(
  z.string().regex(/^[a-f0-9]{64}$/),
  z.strictObject({
    evidence: z.string().trim().min(1),
    model: z.boolean(),
  }),
)
export function approvedEdition(root: string | undefined, revision: string) {
  if (!root) return
  const path = join(root, 'approved-editions.json')
  if (!existsSync(path)) return
  return manifest.parse(JSON.parse(readFileSync(path, 'utf8')))[revision]
}
