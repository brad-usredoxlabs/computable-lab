import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fetchPaperResource, paperPolicy } from '../knowledge/paper/PaperAcquisition.js'
import type { PaperSourceWorkbench, PaperRequest } from '../knowledge/paper/PaperSourceWorkbench.js'
import { proposePublication } from '../cll/literature.js'
import { documentFormatFor } from '../extract/decodeAttachment.js'

export async function downloadSource(value: string, limit: number) {
  const {
    bytes: data,
    contentType,
    url,
  } = await fetchPaperResource(value, limit, 'application/pdf, text/*, */*')
  const basename = new URL(url).pathname.split('/').at(-1) || 'source'
  const fileName =
    data.subarray(0, 5).toString() === '%PDF-'
      ? 'source.pdf'
      : /^text\/html/i.test(contentType)
        ? 'source.html'
        : /\.(fasta|faa|fna|fa)$/i.test(basename) || (await documentFormatFor(basename))
          ? basename
          : /^text\//i.test(contentType)
            ? 'source.txt'
            : ''
  if (!fileName || !data.length) throw Error('Unsupported download')
  return { data, fileName, textOnly: false, url }
}
function firstPages(data: Buffer): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile(
      'pdftotext',
      ['-f', '1', '-l', '2', '-', '-'],
      { timeout: 8000, maxBuffer: 256 * 1024 },
      (e, text) => resolve(e ? '' : text),
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(data)
  })
}
export async function emailPaperMatch(service: PaperSourceWorkbench, actor: string, data: Buffer) {
  const first = (await firstPages(data)).split('\f')[0] ?? ''
  if (!/\babstract\b/i.test(first)) return
  const ids = new Set(
    Array.from(first.matchAll(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi), (m) =>
      m[0].replace(/[.;]+$/, '').toLowerCase(),
    ),
  )
  const [doi] = ids
  if (doi && ids.size === 1) return service.matchingAbstract(actor, doi, first)
  return undefined
}

export async function classify(data: Buffer, name: string, hint: string) {
  const pdf = data.subarray(0, 5).toString() === '%PDF-'
  if (pdf && hint === 'paper') return 'paper'
  if (hint === 'safety_data_sheet') return 'safety_data_sheet'
  if (hint === 'document') return 'document'
  const text = pdf ? await firstPages(data) : data.subarray(0, 64000).toString()
  if (
    !pdf &&
    (/^\s*>[^\n]+\r?\n[ a-z*.-]+/i.test(text) || /\.(fa|fasta|faa|fna)$/i.test(name) || hint === 'sequence')
  ) {
    if (!/^\s*>[^\n]+\r?\n[ a-z*.-]+/i.test(text)) throw Error('Invalid sequence file')
    return 'sequence'
  }
  if (
    /\b(?:material )?safety data sheet\b|\b(?:msds|sds)\b/i.test(
      name.replaceAll('_', ' ') + ' ' + text.slice(0, 1500),
    )
  )
    return 'safety_data_sheet'
  if (
    pdf &&
    data.length <= paperPolicy.maxPdfBytes &&
    /\babstract\b/i.test(text) &&
    /\b(?:introduction|keywords|doi|pubmed|methods)\b|10\.\d{4,9}\//i.test(text)
  )
    return 'paper'
  return 'document'
}

// Resolve only article pages and main PDFs. Supplements and assets keep their own identity.
export async function publicationFromUrl(raw: string) {
  const { hostname, pathname } = new URL(raw)
  const id =
    hostname === 'pubmed.ncbi.nlm.nih.gov'
      ? pathname.match(/^\/(\d{1,10})\/?$/)?.[1]
      : hostname === 'pmc.ncbi.nlm.nih.gov' || hostname === 'www.ncbi.nlm.nih.gov'
        ? pathname.match(/^\/(?:pmc\/)?articles\/(PMC\d{1,12})(?:\/pdf\/(?:[^/]+\.pdf)?)?\/?$/i)?.[1]
        : undefined
  if (!id) return
  // Metadata outages must leave ordinary URL intake available.
  return proposePublication('INGEST PUBLICATION ' + JSON.stringify(id) + ';').catch(() => undefined)
}

export async function gatherPaper(
  service: PaperSourceWorkbench,
  actor: string,
  kind: string,
  value: string,
  bytes?: Buffer,
  name?: string,
  original?: { url: string; bytes?: Buffer; printed?: boolean },
  resolved?: Awaited<ReturnType<typeof publicationFromUrl>>,
  email = false,
) {
  const publication =
    resolved ??
    (kind === 'pmid'
      ? await proposePublication('INGEST PUBLICATION ' + JSON.stringify(value) + ';')
      : undefined)
  const choice =
    publication?.selection ??
    (kind === 'doi'
      ? { method: 'doi' as const, value }
      : kind === 'url' || kind === 'result'
        ? { method: 'url' as const, value }
        : { method: 'upload' as const, value: createHash('sha256').update(bytes!).digest('hex') })
  const selected = await service.select(
    actor,
    choice,
    publication
      ? {
          source: 'europepmc',
          retrievedAt: new Date().toISOString(),
          title: publication.title,
          authors: publication.authors,
          journal: publication.journal,
          year: publication.year,
          pmid: publication.pmid,
          pmcid: publication.pmcid,
          url: publication.url,
          abstract: publication.abstract,
        }
      : undefined,
  )
  const reused =
    selected.status === 'ready' &&
    !!selected.versions.length &&
    (!bytes ||
      createHash('sha256').update(bytes).digest('hex') ===
        (await service.version(actor, selected.id, selected.versions.at(-1)!.revisionRef.id)).paper.pdfSha256)
  const requests: PaperRequest[] = []
  const review = reused
    ? selected
    : await service.acquire(actor, selected.id, bytes, name, original, { requests, email })
  const version = review.versions.at(-1)?.revisionRef.id
  const abstractOnly = review.status === 'needs-upload' && !version && !!review.citation?.abstract?.trim()
  const ready = review.status === 'ready' && !!version
  return {
    id: review.id,
    attempt: {
      at: Date.now(),
      via: reused ? 'reuse' : bytes ? (email ? 'email' : 'upload') : selected.selection.method,
      doi: selected.selection.method === 'doi' ? selected.selection.value : review.citation?.doi,
      pmid: review.citation?.pmid,
      pmcid: review.citation?.pmcid,
      requests,
      outcome: ready ? 'saved' : abstractOnly ? 'abstract-only' : 'review',
    },
    version,
    title: review.title ?? name ?? value,
    reused,
    ready,
    abstractOnly,
    message: review.message,
    missingSupplements: review.supplements?.filter((s) => !s.saved).length ?? 0,
    route: ready
      ? '/library?doc=' + review.id + '&version=' + version
      : abstractOnly
        ? '/library?doc=' + review.id
        : '/literature/paper-intake?paper=' + review.id,
  }
}

export type PaperAttempt = Awaited<ReturnType<typeof gatherPaper>>['attempt']
