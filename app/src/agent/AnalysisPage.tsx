import { AssayTools } from './AssayTools'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '../shared/shell'
import { WorkspaceTabStrip } from '../shared/shell/WorkspaceTabStrip'
import { HarnessChatPane } from './HarnessChatPane'
import { analysisApi, type Analysis, type Table, type Summary, type Cell } from './analysisApi'
import { AnalysisFigure, download } from './AnalysisFigure'
import './AnalysisPage.css'

function DataTable({ table }: { table: Table }) {
  const [sort, setSort] = useState({ column: -1, direction: 1 })
  const [page, setPage] = useState(0)
  const rows = useMemo(() => {
    if (sort.column < 0) return table.data
    return [...table.data].sort((a, b) => {
      const x = a[sort.column],
        y = b[sort.column]
      return (
        sort.direction *
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true }))
      )
    })
  }, [sort, table])
  function csv() {
    const cell = (v: Cell) => {
      const safe = typeof v === 'string' && /^\s*[=+@-]/.test(v) ? "'" + v : v
      return '"' + String(safe ?? '').replaceAll('"', '""') + '"'
    }
    download(
      'analysis.csv',
      new Blob([[table.columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')], {
        type: 'text/csv',
      }),
    )
  }
  return (
    <>
      <div className="pa-row pa-tools">
        <small>
          {rows.length} rows · Page {page + 1} of {Math.max(1, Math.ceil(rows.length / 100))}
        </small>
        <span className="pa-space" />
        <button disabled={!page} onClick={() => setPage(page - 1)}>
          Previous
        </button>
        <button disabled={(page + 1) * 100 >= rows.length} onClick={() => setPage(page + 1)}>
          Next
        </button>
        <button onClick={csv}>CSV</button>
      </div>
      <div className="pa-scroll">
        <table>
          <thead>
            <tr>
              {table.columns.map((name, i) => (
                <th key={i}>
                  <button
                    onClick={() => {
                      setPage(0)
                      setSort({ column: i, direction: sort.column === i ? -sort.direction : 1 })
                    }}
                  >
                    {name} {sort.column === i ? (sort.direction === 1 ? '↑' : '↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(page * 100, page * 100 + 100).map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{String(v ?? '')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

const demo = `# Synthetic example
import plotly.express as px
x = np.linspace(0, 6, 80)
df = pd.DataFrame({"Time": x, "Signal": np.sin(x) * np.exp(-x/4)})
px.line(df, x="Time", y="Signal", title="Damped signal · synthetic data").show()`

function Workspace({ id, figure }: { id?: string; figure: number }) {
  const navigate = useNavigate()
  const [item, setItem] = useState<Analysis>()
  const [items, setItems] = useState<Summary[]>([])
  const [tab, setTab] = useState('Code')
  const [code, setCode] = useState(id ? '' : demo)
  const [title, setTitle] = useState(id ? '' : 'Synthetic example')
  const [recordIds, setRecordIds] = useState('')
  const [busy, setBusy] = useState(!!id)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    analysisApi<{ items: Summary[] }>('list')
      .then((result) => {
        if (active) setItems(result.items)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    if (id)
      analysisApi<Analysis>('get', { analysisId: id })
        .then((result) => {
          if (!active) return
          setItem(result)
          setCode(result.code)
          setTitle(result.title)
          setRecordIds(result.inputs.map((d) => d.id).join(', '))
          setTab(
            result.figures.length
              ? 'Figure ' + Math.min(figure, result.figures.length)
              : result.tables.length
                ? 'Data'
                : 'Output',
          )
        })
        .catch((e) => {
          if (active) setError(e.message)
        })
        .finally(() => {
          if (active) setBusy(false)
        })
    return () => {
      active = false
    }
  }, [id, figure])
  const inputs = recordIds.split(/[,\s]+/).filter(Boolean)
  const changed = inputs.join() !== item?.inputs.map((d) => d.id).join()
  const dirty = item && (item.code !== code || item.title !== title || changed)
  const tables = useMemo(
    () => [
      ...(item?.tables ?? []),
      ...(item?.inputs ?? []).map((d) => {
        const columns = Array.from(new Set(d.rows.flatMap((row) => Object.keys(row))))
        return { name: d.id, columns, data: d.rows.map((row) => columns.map((c) => row[c] ?? null)) }
      }),
    ],
    [item],
  )
  const [tableIndex, setTableIndex] = useState(0)
  async function perform(save: boolean) {
    if (
      save &&
      !window.confirm(
        'Save this version, including the script, input snapshots and outputs, to your private analysis library?',
      )
    )
      return
    setBusy(true)
    setError('')
    try {
      if (save && item) {
        await analysisApi('save', { analysisId: id, digest: item.digest, confirm: true })
        setItem({ ...item, saved: true })
        setItems(items.map((i) => (i.id === id ? { ...i, saved: true } : i)))
      } else {
        const result = await analysisApi<{ id: string }>('run', {
          code,
          title,
          parent: id,
          ...(changed ? { recordIds: inputs } : {}),
        })
        navigate('/pi-analysis/' + result.id)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const figureIndex = Number(tab.split(' ')[1]) - 1
  const tabs = [
    ...(item?.figures ?? []).map((_, i) => 'Figure ' + (i + 1)),
    ...(tables.length ? ['Data'] : []),
    'Code',
    ...(item ? ['Output', 'Details'] : []),
  ]
  return (
    <main className="pi-analysis">
      <div className="pa-row">
        <strong className="pa-label">PYTHON ANALYSIS</strong>
        <span className="pa-space" />
        <select
          aria-label="Analysis history"
          value={id ?? ''}
          onChange={(e) => navigate('/pi-analysis/' + e.target.value)}
        >
          <option value="">New analysis</option>
          {items.map((r) => (
            <option key={r.id} value={r.id}>
              {r.saved ? 'Saved · ' : ''}
              {r.title} · {new Date(r.created).toLocaleString()}
            </option>
          ))}
        </select>
        {item?.runId && <Link to={'/runs/' + item.runId}>Return to run</Link>}
      </div>
      <h1>{item?.title ?? (id ? 'Analysis' : 'New analysis')}</h1>
      <div className="pa-row">
        <small>
          {item
            ? new Date(item.created).toLocaleString() +
              ' · ' +
              (item.elapsed / 1000).toFixed(1) +
              ' s · ' +
              (item.saved ? 'Saved privately' : 'Draft · 24 hours')
            : 'Ask Pi to draw a graph or run the synthetic example below.'}
        </small>
        <span className="pa-space" />
        {item?.parent && items.some((i) => i.id === item.parent) && (
          <Link to={'/pi-analysis/' + item.parent}>Previous version</Link>
        )}
        {item && (
          <button disabled={busy || item.saved || !!dirty} onClick={() => perform(true)}>
            {item.saved ? 'Saved' : 'Save analysis'}
          </button>
        )}
        <button className="pa-primary" disabled={busy || !code.trim()} onClick={() => perform(false)}>
          {busy ? 'Working…' : item ? 'Rerun' : 'Run Python'}
        </button>
      </div>
      {dirty && (
        <small>
          Edited code or inputs · Rerun to create a new version. Displayed results are from the previous
          version.
        </small>
      )}
      <AssayTools analysisId={id} recordIds={inputs} busy={busy} setBusy={setBusy} onError={setError} />
      {error && <pre role="alert">{error}</pre>}
      <section className="pa-card">
        <nav className="pa-row">
          {tabs.map((name) => (
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
              {name}
            </button>
          ))}
        </nav>
        {item?.figures[figureIndex] && (
          <AnalysisFigure key={figureIndex} index={figureIndex} figure={item.figures[figureIndex]} />
        )}
        {tab === 'Data' && tables[tableIndex] && (
          <>
            <select
              className="pa-table-select"
              aria-label="Data table"
              value={tableIndex}
              onChange={(e) => setTableIndex(Number(e.target.value))}
            >
              {tables.map((t, i) => (
                <option value={i} key={i}>
                  {t.name}
                </option>
              ))}
            </select>
            <DataTable table={tables[tableIndex]} key={tableIndex} />
          </>
        )}
        {tab === 'Code' && (
          <div className="pa-code">
            <label>
              Title
              <input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
            </label>
            {item?.inputs[0]?.origin === 'upload' ? (
              <small>Imported table · {item.inputs[0].rows.length} rows. Use df to access the data.</small>
            ) : (
              <label>
                Measurement IDs · comma-separated
                <input
                  placeholder="Optional · MSR-…"
                  value={recordIds}
                  onChange={(e) => setRecordIds(e.target.value)}
                />
              </label>
            )}
            <small>
              Use df for combined rows, datasets[id] for a measurement, table(df) for a table. NumPy, pandas
              and pyplot are available as np, pd and plt.
            </small>
            <textarea
              aria-label="Python code"
              spellCheck={false}
              maxLength={24000}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button onClick={() => download('analysis.py', new Blob([code], { type: 'text/plain' }))}>
              Download Python
            </button>
          </div>
        )}
        {tab === 'Output' && <pre>{item?.log || 'No printed output.'}</pre>}
        {tab === 'Details' && item && (
          <div className="pa-code">
            <b>Input snapshots</b>
            {item.inputs.length ? (
              item.inputs.map((d) => (
                <code key={d.id}>
                  {d.id} · {d.rows.length} rows · {d.revision}
                </code>
              ))
            ) : (
              <small>No measurement records supplied.</small>
            )}
            <b>Python {item.environment.python}</b>
            <p>{item.environment.packages.join(' · ')}</p>
            <code>Analysis SHA-256 · {item.digest}</code>
            <button
              onClick={() =>
                download('analysis.json', new Blob([JSON.stringify(item)], { type: 'application/json' }))
              }
            >
              Download complete snapshot
            </button>
          </div>
        )}
      </section>
    </main>
  )
}

export default function AnalysisPage() {
  const { analysisId } = useParams()
  const [params] = useSearchParams()
  const n = Number(params.get('figure'))
  const figure = Number.isInteger(n) && n > 0 ? n : 1
  return (
    <AppShell
      brand="Analysis"
      layout="workspace"
      topbarTabs={<WorkspaceTabStrip />}
      rightPaneHasChat
      rightPane={<HarnessChatPane />}
      leftPane={<Workspace key={analysisId + ':' + figure} id={analysisId} figure={figure} />}
    />
  )
}
