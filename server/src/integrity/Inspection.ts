import type { AppContext } from '../server.js'
import { digest } from './Ledger.js'
import { parseRecord } from '../store/RecordParser.js'
import { controlled } from './Boundary.js'

export async function inspectIntegrity({ boundary, repoAdapter, recordsDir }: AppContext) {
  const packet = boundary.exportEvidence()
  const latest = new Map(packet?.receipts.map((r) => [r.event.evidence.id, r] as const))
  const rows: { id: string; path: string; status: string; state: string; sequence: number }[] = []
  const paths = new Set<string>()
  for (const { event } of latest.values()) {
    const { id, path, sha256, state } = event.evidence
    paths.add(path)
    const file = await repoAdapter.getFile(path)
    const status =
      event.phase === 'prepare'
        ? 'Pending recovery'
        : !file
          ? 'Missing'
          : digest(file.content) !== sha256
            ? 'Content mismatch'
            : 'Verified'
    rows.push({ id, path, status, state: state ?? 'Evidence', sequence: event.sequence })
  }
  for (const path of await repoAdapter.listFiles({ directory: recordsDir, pattern: '*.yaml', recursive: true })) {
    if (paths.has(path)) continue
    const file = await repoAdapter.getFile(path)
    const record = file && parseRecord(file.content, path).envelope
    if ((record && controlled(record)) || path.includes('/controlled-document/'))
      rows.push({
        id: record?.recordId ?? path,
        path,
        status: 'Unsigned or misplaced',
        state: 'Untrusted',
        sequence: 0,
      })
  }
  return {
    fingerprint: packet ? digest(packet.publicKey) : null,
    events: packet?.receipts.length ?? 0,
    rows,
    checked: new Date().toISOString(),
  }
}
