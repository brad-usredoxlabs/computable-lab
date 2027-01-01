import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCssRules } from './cssRuleScan'

/**
 * LAYOUT-SCROLL-1 — the Analysis page's two pane roots must each be a
 * constrained, independently scrollable door. The AppShell workspace panes are
 * react-resizable-panels Panels with inline overflow:hidden; the page-owned
 * content roots (.analysis / .analysis-right) must therefore fill the pane box
 * and scroll. A prior fix (SHELL-PANE-SCROLL-1 / FAME-LAYOUT-1) added
 * overflow:auto + flex, but reports continued that content ran off the bottom
 * and the Analyze / chromatogram areas were unreachable. Adding an explicit
 * height:100% makes the scroll door definite in contexts where flex-basis:auto
 * alone does not constrain the box (agent overlay, narrow viewports, etc.),
 * matching the working pattern used by .graph-search and .record-create-panel.
 */

const CSS_PATH = resolve(process.cwd(), 'src/analysis/AnalysisPage.css')

function scrollDoorViolations(css: string): string[] {
  const rules = parseCssRules(css)
  const unconditional = rules.filter((r) => r.atContext.length === 0)
  const violations: string[] = []

  const left = unconditional.find((r) => /^\s*\.analysis\s*$/.test(r.selector))
  if (!left) {
    violations.push('no unconditional .analysis rule found')
  } else {
    if (!/overflow\s*:\s*auto\b/.test(left.decls)) {
      violations.push('.analysis no longer declares overflow: auto')
    }
    if (!/height\s*:\s*100%\s*(;|$)/.test(left.decls)) {
      violations.push('.analysis does not declare height: 100% (scroll door is not constrained)')
    }
  }

  const right = unconditional.find((r) => /^\s*\.analysis-right\s*$/.test(r.selector))
  if (!right) {
    violations.push('no unconditional .analysis-right rule found')
  } else {
    if (!/overflow\s*:\s*auto\b/.test(right.decls)) {
      violations.push('.analysis-right no longer declares overflow: auto')
    }
    if (!/height\s*:\s*100%\s*(;|$)/.test(right.decls)) {
      violations.push('.analysis-right does not declare height: 100% (scroll door is not constrained)')
    }
  }

  return violations
}

describe('AnalysisPage scroll-door layout pin', () => {
  it('.analysis and .analysis-right are page-owned scroll doors with a definite height', () => {
    const css = readFileSync(CSS_PATH, 'utf8')
    expect(scrollDoorViolations(css)).toEqual([])
  })

  it('the height pin is non-vacuous: missing height:100% is reported', () => {
    const defective = `
      .analysis { overflow: auto; flex: 1 1 auto; min-height: 0; }
      .analysis-right { overflow: auto; flex: 1 1 auto; min-height: 0; }
    `
    expect(scrollDoorViolations(defective)).toEqual([
      '.analysis does not declare height: 100% (scroll door is not constrained)',
      '.analysis-right does not declare height: 100% (scroll door is not constrained)',
    ])
  })
})
