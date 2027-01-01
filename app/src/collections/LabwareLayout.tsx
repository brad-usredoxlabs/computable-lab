import { useState } from 'react'
import { apiClient } from '../shared/api/client'
import { useTemplates, type Template } from './LabwareTemplates'
import './LabwareLayout.css'

export type Geometry = Record<string, string>
type Layout = {
  addressing?: string
  linear_count?: number
  label: string
  kind: string
  rows?: number
  columns?: number
  capacity?: number
}
function layoutOf({ definition }: Template): Layout {
  const { topology, display_name, render_hints, capacity } = definition
  const profile = render_hints?.profile
  return {
    label: display_name,
    kind: profile === 'tubeset' ? 'tube rack' : (profile ?? topology.addressing),
    ...topology,
    ...(capacity ? { capacity: capacity.max_well_volume_uL } : {}),
  }
}
const maxVolume = 'capacity.max_well_volume_uL'
export function chooseLayout(current: Geometry, layout: Layout): Geometry {
  const next = { ...current }
  // Remove only preset-supplied capacity. Independently typed values belong to the user.
  if (next.presetCapacity && next[maxVolume] === next.presetCapacity) next[maxVolume] = ''
  delete next.presetCapacity
  delete next.layoutSource
  delete next.layoutPassage
  if (layout.capacity) next[maxVolume] = next.presetCapacity = String(layout.capacity)
  return {
    ...next,
    layoutKind: layout.kind,
    layoutLabel: layout.label,
    'topology.addressing': layout.addressing ?? (layout.rows ? 'grid' : 'single'),
    'topology.rows': String(layout.rows ?? ''),
    'topology.columns': String(layout.columns ?? ''),
    'topology.linear_count': String(layout.linear_count ?? ''),
  }
}

type Match = { layout: Layout; passage: string; url: string }
// Only offer labelled grids. Tube sizes and rack heights in adjacent columns can
// refer to different products and must never be combined into one definition.
export function documentLayouts(pages: unknown, recordId: string): Match[] {
  const matches: Match[] = []
  if (!Array.isArray(pages)) return matches
  for (const page of pages) {
    if (typeof page?.text !== 'string' || !Number.isInteger(page.pageNumber) || page.pageNumber < 1) continue
    for (const line of page.text.split(/\r?\n/)) {
      const match =
        /\b(rack|plate)\s+(?:format|layout|array)\s*[:=-]?\s*(\d{1,2})\s*[x×]\s*(\d{1,2})\b/i.exec(line)
      if (!match) continue
      const rows = Number(match[2]),
        columns = Number(match[3])
      const rack = match[1].toLowerCase() === 'rack'
      const count = /\b(\d+)\s*(?:tubes|wells)\b/i.exec(line)
      if (!rows || !columns || (count && Number(count[1]) !== rows * columns)) continue
      matches.push({
        layout: {
          kind: rack ? 'tube rack' : 'plate',
          label: rows * columns + (rack ? ' tubes' : ' wells'),
          rows,
          columns,
        },
        passage: line.trim().replace(/\s+/g, ' '),
        url: apiClient.vendorPdfBlobUrl(recordId) + '#page=' + page.pageNumber,
      })
    }
  }
  return matches
}

function SavedLayout({ select }: { select: (match: Match) => void }) {
  const [query, setQuery] = useState('')
  const [records, setRecords] = useState<Array<{ recordId: string; title: string }>>([])
  const [matches, setMatches] = useState<Match[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function search() {
    setBusy(true)
    setMessage('')
    setMatches([])
    setRecords([])
    try {
      const term = query.trim()
      const { records } = await apiClient.searchRecordsByKind(term, 'vendor-pdf')
      // Vendor names and product families may only share a prefix.
      if (!records.length && term.length > 4) {
        const prefix = term.slice(0, 4)
        const related = await apiClient.searchRecordsByKind(prefix, 'vendor-pdf')
        setRecords(related.records)
        setMessage(
          related.records.length
            ? 'Related filenames containing “' + prefix + '”'
            : 'No matching filenames. Try a product family or part of its name.',
        )
      } else {
        setRecords(records)
        if (!records.length) setMessage('No matching filenames.')
      }
    } catch {
      setMessage('Could not search saved PDFs. Try again.')
    } finally {
      setBusy(false)
    }
  }
  async function inspect(recordId: string, title: string) {
    setBusy(true)
    setMessage('')
    setMatches([])
    try {
      const record = await apiClient.getRecord(recordId)
      const found = documentLayouts(record.payload.extractedText, recordId)
      setMatches(found)
      setMessage(
        found.length
          ? title
          : 'No labelled rack or plate grid found in ' + title + '. Choose a layout below.',
      )
    } catch {
      setMessage('Could not read the saved PDF.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details>
      <summary>Find a layout in saved PDFs</summary>
      <div className="labware-file-query">
        <input
          aria-label="Saved PDF filename"
          placeholder="Product family or filename"
          value={query}
          disabled={busy}
          onChange={(e) => {
            setQuery(e.target.value)
            setRecords([])
            setMatches([])
            setMessage('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && query.trim().length >= 2) {
              e.preventDefault()
              void search()
            }
          }}
        />
        <button type="button" disabled={busy || query.trim().length < 2} onClick={search}>
          Search library
        </button>
      </div>
      {records.map((r) => (
        <button type="button" disabled={busy} key={r.recordId} onClick={() => inspect(r.recordId, r.title)}>
          {r.title}
        </button>
      ))}
      <p role="status">{busy ? 'Reading library…' : message}</p>
      {matches.map((m, i) => (
        <div key={i}>
          <a href={m.url} target="_blank" rel="noreferrer">
            Page {m.url.split('#page=')[1]}
          </a>{' '}
          · {m.passage}
          <button type="button" onClick={() => select(m)}>
            Use {m.layout.rows} × {m.layout.columns} {m.layout.kind}
          </button>
        </div>
      ))}
    </details>
  )
}

export function LabwareLayout({
  geometry,
  select,
  adopt,
  saving,
  name,
}: {
  geometry: Geometry
  adopt?: ((template: Template) => Promise<void>) | undefined
  saving: boolean
  name: string
  select: (layout: Layout, source?: Match) => void
}) {
  const { templates, error } = useTemplates()
  const [filter, setFilter] = useState('')
  const visible = templates.filter((t) =>
    t.definition.display_name.toLowerCase().includes(filter.trim().toLowerCase()),
  )
  const selected = templates.find(
    (t) =>
      t.definition.display_name === geometry.layoutLabel ||
      (!geometry.layoutLabel && t.definition.display_name.toLowerCase() === name.trim().toLowerCase()),
  )
  const rows = Number(geometry['topology.rows']),
    columns = Number(geometry['topology.columns'])
  const grid =
    geometry['topology.addressing'] !== 'single' &&
    geometry['topology.addressing'] !== 'linear' &&
    rows > 0 &&
    columns > 0
  return (
    <section className="labware-layout" aria-label="Labware layout">
      <strong>Choose a container</strong>
      <p>For bench work, choose the layout and confirm the labware term. Measurements are optional.</p>
      <SavedLayout select={(m) => select(m.layout, m)} />
      {error && <p role="status">{error}</p>}
      {selected && (
        <div className="template-summary">
          <strong>{selected.definition.display_name}</strong>
          {selected.local === null ? (
            'Local availability unknown'
          ) : selected.local ? (
            <a href={'/record/' + encodeURIComponent(selected.definition.recordId)}>View local definition</a>
          ) : (
            adopt && (
              <button type="button" disabled={saving} onClick={() => void adopt(selected)}>
                Save registry definition to lab
              </button>
            )
          )}
          <p>
            Generic definitions are available for planning. Choosing a layout adds no physical inventory.
          </p>
        </div>
      )}
      {templates.length > 0 && (
        <>
          <input
            type="search"
            aria-label="Filter registry templates"
            placeholder="Filter registry templates"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="template-list">
            {visible.map((t) => {
              const layout = layoutOf(t)
              return (
                <button
                  type="button"
                  key={t.definition.id}
                  aria-pressed={selected === t}
                  onClick={() => select(layout)}
                >
                  {layout.label}
                  {layout.rows ? ' · ' + layout.rows + ' × ' + layout.columns : ''}
                </button>
              )
            })}
            {!visible.length && <p>No matching templates. Use the custom layout below.</p>}
          </div>
        </>
      )}
      <button type="button" onClick={() => select({ label: 'Single container', kind: 'single' })}>
        Single container
      </button>
      {geometry.layoutSource && (
        <p>
          <a href={geometry.layoutSource} target="_blank" rel="noreferrer">
            Saved PDF · page {geometry.layoutSource.split('#page=')[1]}
          </a>{' '}
          · {geometry.layoutPassage}
        </p>
      )}
      {geometry.layoutKind === 'tube rack' && (
        <p>Each position holds an individual tube. Tube volume and cap type vary by product.</p>
      )}
      {grid && Number.isInteger(rows) && Number.isInteger(columns) && rows <= 26 && columns <= 32 && (
        <div
          role="img"
          aria-label={
            geometry.layoutKind === 'plate'
              ? rows * columns + '-well layout preview'
              : rows + ' × ' + columns + ' ' + (geometry.layoutKind || 'grid') + ' preview'
          }
          className="labware-grid"
          style={{ gridTemplateColumns: 'repeat(' + (columns + 1) + ',1fr)' }}
        >
          <span />
          {Array.from({ length: columns }, (_, c) => (
            <span key={c}>{c + 1}</span>
          ))}
          {Array.from({ length: rows }, (_, r) => [
            <span key={'label' + r}>{String.fromCharCode(65 + r)}</span>,
            ...Array.from({ length: columns }, (_, c) => (
              <i key={r + '-' + c} className={geometry.layoutKind === 'tube rack' ? 'tube' : ''} />
            )),
          ])}
        </div>
      )}
    </section>
  )
}
