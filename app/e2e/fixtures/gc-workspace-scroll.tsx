/** Layout fixture: the production pane, GC plot and page styles, with enough
 * evidence to overflow vertically. No analysis or persistence requests. */
import React from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AppShell } from '../../src/shared/shell/AppShell'
import { ThemeProvider } from '../../src/shared/shell/useTheme'
import { GcOverlayPlot } from '../../src/run/gc/working/GcOverlayPlot'
import '../../src/run/gc/working/GcWorkingAnalyzer.css'
import '../../src/run/gc/working/GcWorkingStandardReview.css'

const standard = new URLSearchParams(location.search).has('standard')
const traces = Array.from({ length: 10 }, (_, i) => ({
  id: `sample-${i}`, label: `Sample ${i + 1}`, role: 'sample' as const,
  timeMin: [0, 0.5, 1, 1.5, 2], signalPa: [0, 10000, 0, 8 + i, 0], t0Min: 0, tEndMin: 2,
  integrationOffRegions: [{startMin: 0.25, endMin: 1}],
  sourceSampleCount: 5, representation: 'full-resolution' as const,
  peaks: [{peak: 1, rt_min: 1.5, area_pa_min: 1, height_pa: 8 + i}],
}))
const noop = () => {}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter><ThemeProvider>
    <AppShell brand="GC Analysis" layout="workspace" focusMode journeyMap={false}
      topbarTabs={<span />} rightPaneHasChat
      rightPane={<label>Conversation<textarea aria-label="Message" /></label>}
      leftPane={
        <main className={standard ? 'gc-visual gc-standard' : 'gc-visual'} data-testid="gc-scroll-surface">
          <header><h1>{standard ? 'Review GC standard' : 'Compare GC samples'}</h1><button>Save analysis</button></header>
          <section>
            <h2>Selected acquisitions</h2>
            <ul>{traces.map(trace => <li key={trace.id}><p>{trace.label} · original acquisition</p></li>)}</ul>
          </section>
          <GcOverlayPlot traces={traces} hidden={[]} normalization="raw" shifts={{}}
            focus={null} onFocus={noop} onVisibility={noop} onNormalization={noop} onWindow={noop} />
          <section className="gc-visual__matrix">
            <h2>Measured peak areas</h2>
            <div className="gc-visual__scroll">
              <table><thead><tr><th>Compound</th><th>Area (pA·min)</th></tr></thead>
                <tbody>{Array.from({ length: 60 }, (_, i) => <tr key={i}><th>Peak {i + 1}</th><td>{i + 1}</td></tr>)}</tbody>
              </table>
            </div>
            <p data-testid="last-evidence">End of measured evidence</p>
          </section>
        </main>
      }
    />
  </ThemeProvider></BrowserRouter>,
)
