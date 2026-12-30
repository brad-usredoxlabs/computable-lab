import plotlyUrl from 'plotly.js-basic-dist-min/plotly-basic.min.js?url'
type Renderer = typeof import('plotly.js-basic-dist-min')
let library: Promise<Renderer> | undefined
// This pinned local UMD asset is loaded independently of sandbox output.
function loadPlotly() {
  return (library ??= new Promise<Renderer>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = plotlyUrl
    script.onload = () => resolve({ default: (window as unknown as { Plotly: Renderer['default'] }).Plotly })
    script.onerror = () => {
      library = undefined
      reject(Error('Could not load interactive charts.'))
    }
    document.head.append(script)
  }))
}
import { useEffect, useRef, useState } from 'react'
import type { Cell, Figure } from './analysisApi'

export function download(file: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = file
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

async function safeSvg(svg: string) {
  const { default: purify } = await import('dompurify')
  const clean = purify.sanitize(svg, {
    ALLOWED_TAGS: [
      'svg',
      'g',
      'defs',
      'rect',
      'circle',
      'ellipse',
      'path',
      'polygon',
      'polyline',
      'line',
      'use',
      'clipPath',
      'text',
      'tspan',
      'title',
      'desc',
      'pattern',
      'linearGradient',
      'stop',
    ],
    ALLOWED_ATTR: [
      'xmlns',
      'xmlns:xlink',
      'id',
      'viewBox',
      'width',
      'height',
      'transform',
      'x',
      'y',
      'x1',
      'x2',
      'y1',
      'y2',
      'd',
      'r',
      'rx',
      'ry',
      'cx',
      'cy',
      'points',
      'href',
      'xlink:href',
      'style',
      'fill',
      'stroke',
      'stroke-width',
      'stroke-opacity',
      'fill-opacity',
      'opacity',
      'clip-path',
      'font-size',
      'text-anchor',
      'preserveAspectRatio',
    ],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  })
  const doc = new DOMParser().parseFromString(clean, 'image/svg+xml')
  if (doc.documentElement.localName !== 'svg') throw Error('SVG unavailable. Use PNG.')
  for (const node of doc.querySelectorAll('*'))
    for (const a of Array.from(node.attributes)) {
      if (a.localName === 'href' && !/^#[\w.-]+$/.test(a.value)) node.removeAttributeNode(a)
      else if (
        ['style', 'fill', 'stroke', 'clip-path'].includes(a.name) &&
        /url|@|\\|\/\*/i.test(a.value.replace(/url\(\s*['"]?#[\w.-]+['"]?\s*\)/gi, ''))
      )
        node.removeAttributeNode(a)
    }
  return new XMLSerializer().serializeToString(doc)
}

const plain = (x: Cell) =>
  typeof x === 'string' ? x.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') : x

export function AnalysisFigure({ figure, index }: { figure: Figure; index: number }) {
  const chart = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(1)
  const [ready, setReady] = useState(figure.type === 'image')
  useEffect(() => {
    const node = chart.current
    if (!node || figure.type !== 'plotly') return
    let active = true
    let dispose: () => void
    loadPlotly()
      .then(async ({ default: p }) => {
        if (!active) return
        const resize = new ResizeObserver(() => {
          if (node.clientWidth) p.Plots.resize(node)
        })
        dispose = () => {
          resize.disconnect()
          p.purge(node)
        }
        await p.newPlot(
          node,
          figure.traces.map((t) => ({ ...t, name: plain(t.name), x: t.x.map(plain), y: t.y.map(plain) })),
          {
            title: { text: plain(figure.title) },
            xaxis: { title: { text: plain(figure.x) }, type: figure.xlog ? 'log' : '-' },
            yaxis: { title: { text: plain(figure.y) }, type: figure.ylog ? 'log' : '-' },
            colorway: ['#087b79', '#ce5931', '#4253b1', '#a53d74', '#bc8b19'],
            margin: { t: 60, r: 35, b: 70, l: 80 },
            hovermode: 'closest',
          },
          {
            responsive: true,
            displaylogo: false,
            scrollZoom: true,
            showLink: false,
            modeBarButtonsToRemove: ['toImage'],
          },
        )
        if (active) {
          resize.observe(node)
          setReady(true)
        }
      })
      .catch((e) => setError(e.message))
    return () => {
      active = false
      dispose?.()
    }
  }, [figure])
  async function save(format: string) {
    try {
      const file = 'figure-' + (index + 1) + '.' + format
      const plot = figure.type === 'plotly' ? (await loadPlotly()).default : null
      if (format === 'svg') {
        const svg =
          figure.type === 'image'
            ? figure.svg
            : await (await fetch(await plot!.toImage(chart.current!, { format: 'svg' }))).text()
        download(file, new Blob([await safeSvg(svg)], { type: 'image/svg+xml' }))
        return
      }
      const uri =
        figure.type === 'image'
          ? 'data:image/png;base64,' + figure.png
          : await plot!.toImage(chart.current!, { format: 'png', scale: 2 })
      const png = await (await fetch(uri)).blob()
      if (format === 'png') return download(file, png)
      const { PDFDocument } = await import('pdf-lib')
      const doc = await PDFDocument.create()
      const image = await doc.embedPng(await png.arrayBuffer())
      const { width, height } = image.scaleToFit(792, 612)
      doc.addPage([width, height]).drawImage(image, { width, height })
      download(file, new Blob([new Uint8Array(await doc.save())], { type: 'application/pdf' }))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <>
      <div className="pa-row pa-tools">
        {figure.type === 'image' ? (
          <>
            <button aria-label="Zoom out" onClick={() => setZoom(Math.max(1, zoom - 0.5))}>
              −
            </button>
            <button onClick={() => setZoom(1)}>{zoom * 100}%</button>
            <button aria-label="Zoom in" onClick={() => setZoom(Math.min(4, zoom + 0.5))}>
              +
            </button>
          </>
        ) : (
          <small>Drag to zoom · Double-click to reset</small>
        )}
        <span className="pa-space" />
        {['png', 'svg', 'pdf'].map((f) => (
          <button key={f} disabled={!ready} onClick={() => save(f)}>
            {f.toUpperCase()}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {figure.type === 'plotly' ? (
        <div ref={chart} className="pa-chart" />
      ) : (
        <div className="pa-image">
          <img
            style={{ width: zoom * 100 + '%' }}
            src={'data:image/png;base64,' + figure.png}
            alt={'Figure ' + (index + 1)}
          />
        </div>
      )}
    </>
  )
}
