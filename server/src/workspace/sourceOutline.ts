export type Row = { stepId: string; label: string; page: number; section: string; quote: string }
export type Outline = { protocol: Row[]; formulation: Row[]; limited: boolean }

// Preserve document order and explicit section boundaries. Headings identify
// separate lists, never an inferred call, branch choice or executable operation.
export function sourceOutline(pages: Array<{ pageNumber: number; text: string }>): Outline {
  const result: Outline = { protocol: [], formulation: [], limited: false }
  let remaining = 120000
  const headings: string[] = []
  let fence = false
  for (const { pageNumber: page, text } of pages) {
    const portion = text.slice(0, remaining)
    remaining -= portion.length
    if (portion.length < text.length) result.limited = true
    const lines = portion.split(/\r?\n/)
    if (portion.length < text.length) lines.pop()
    for (const [index, line] of lines.entries()) {
      const quote = line.trim()
      if (!quote) continue
      if (/^(?:~~~|```)/.test(quote)) {
        fence = !fence
        continue
      }
      if (fence) continue
      const heading = /^(#{1,6})\s+(.+)/.exec(quote)
      if (heading) {
        headings.length = heading[1]!.length - 1
        headings.push(heading[2]!.replace(/:$/, '').trim())
        continue
      }
      const recipe = headings.find((h) => h && /^(?:formulation|recipe|composition|ingredients?)\b/i.test(h))
      const last = result.protocol.at(-1)
      if (
        !recipe &&
        last &&
        last.page === page &&
        /^\s+/.test(line) &&
        !/^\d+[.)]\s/.test(quote) &&
        last.section === (headings.filter((h) => h && !/^steps$/i.test(h)).at(-1) || '')
      ) {
        last.quote += '\n' + line
        last.label += ' ' + quote
        continue
      }
      const numbered = /^\d+[.)]\s+(.+)/.exec(quote)
      if (!recipe && (!numbered || /^(?:materials|equipment|references|supplies)\b/i.test(headings.at(-1) ?? '')))
        continue
      const section = recipe || headings.filter((h) => h && !/^steps$/i.test(h)).at(-1) || ''
      const rows = recipe ? result.formulation : result.protocol
      if (rows.length >= 300) {
        result.limited = true
        continue
      }
      rows.push({
        page,
        quote,
        stepId: 'line-' + page + '-' + index,
        section,
        label: numbered?.[1] ?? quote.replace(/^[-*+]\s+/, ''),
      })
    }
    if (!remaining) {
      result.limited = true
      break
    }
  }
  return result
}
