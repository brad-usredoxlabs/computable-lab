import { Fragment, useState, type ReactNode } from 'react'

// These are display abbreviations only. An ID in model prose grants no authority
// to navigate, fetch a record or mark the associated claim as verified.
const kinds: Record<string, string> = {
  MSP: 'Material', VPR: 'Product', CALC: 'Calculation', DM: 'Formula',
  REV: 'Revision', PRT: 'Protocol', EVG: 'Event graph', LW: 'Labware', evt: 'Event',
}
const idPattern = /\b(?:(?:MSP|VPR|CALC|DM|REV|LW|EVG|PRT(?:-procedure|-family)?)-[\da-fA-F]{12,}(?:-v\d+)?|evt-[a-z_]+-[a-z0-9]{7,})(?![\w-])/g
const accents = /\b[Ss]tep \d+(?:\.\d+)?\b|["“][^"”\n]{2,64}["”]|(?<![\w.])[+−-]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?[ \u00a0]?(?:%|°[CF]|[fpnµμumkM]?(?:[Ll]|g|M|mol|m|s|Hz)|cells?|rpm|min|hours?|minutes?|seconds?)(?:\/[nµμum]?[Ll])?(?!\w)/g

function shortName(id: string) {
  const kind = kinds[id.split('-')[0]]
  const suffix = id.replace(/-v\d+$/, '').slice(-4)
  return kind + ' ' + suffix + (id.match(/-v(\d+)$/)?.[0].replace('-', ' ') ?? '')
}

// When two suffixes collide, retain the full IDs rather than conflating them.
export function ambiguousNames(text: string) {
  const seen = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const [id] of text.matchAll(idPattern)) {
    const label = shortName(id)
    if (seen.has(label) && seen.get(label) !== id) ambiguous.add(label)
    seen.set(label, id)
  }
  return ambiguous
}

function Identifier({id, ambiguous}: {id: string, ambiguous: Set<string>}) {
  const [open, setOpen] = useState(false)
  const label = shortName(id)
  if (ambiguous.has(label)) return <code>{id}</code>
  return <button type="button" className="reply-id" aria-expanded={open} title={id}
    aria-label={open ? 'Shorten ' + id : 'Show full ID for ' + label}
    onClick={() => setOpen(!open)}>{open ? id : label}</button>
}

function accented(text: string) {
  const parts: ReactNode[] = []
  let start = 0
  for (const match of text.matchAll(accents)) {
    const value = match[0]
    const style = /^["“]/.test(value) ? 'term' : /^[Ss]/.test(value) ? 'step' : 'quantity'
    parts.push(text.slice(start, match.index), <span key={match.index} className={'reply-' + style}>{value}</span>)
    start = match.index! + value.length
  }
  return parts.length ? <>{parts}{text.slice(start)}</> : text
}

export function replyProse(text: string, ambiguous: Set<string>, cite?: (part: string) => ReactNode) {
  // Give citation tokens to the caller intact, even when they contain record IDs.
  const parts = text.split(/(\[source:[A-Za-z0-9_-]+\])/g)
  return parts.map((part, i) => {
    if (i % 2) return <Fragment key={i}>{cite ? cite(part) : part}</Fragment>
    const children: ReactNode[] = []
    let start = 0
    for (const match of part.matchAll(idPattern)) {
      children.push(<Fragment key={match.index}>
        {accented(part.slice(start, match.index))}<Identifier id={match[0]} ambiguous={ambiguous}/>
      </Fragment>)
      start = match.index! + match[0].length
    }
    return <Fragment key={i}>{children}{accented(part.slice(start))}</Fragment>
  })
}

// Give long, unformatted answers breathing room at existing sentence boundaries.
// Never reconstruct a mixed Markdown paragraph or change the copied source.
const sentences = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity:'sentence'}) : null
export function replyParagraphs(text: string) {
  if (!sentences || text.length < 300 || text.includes('\n')) return [text]
  const paragraphs: string[] = []
  let current = ''
  for (const {segment} of sentences.segment(text)) {
    if (current.length >= 90 && current.length + segment.length > 260) {
      paragraphs.push(current)
      current = ''
    }
    current += segment
  }
  if (current) paragraphs.push(current)
  return paragraphs
}

type MarkdownElement = NonNullable<import('react-markdown').ExtraProps['node']>
type Inline = MarkdownElement['children'][number]

// Locate the sentence in visible text, so Markdown delimiters don't affect
// sentence boundaries. Treat code and math as opaque inline objects.
function visibleText(node: Inline): string {
  if (node.type === 'text') return node.value
  if (node.type !== 'element') return ''
  if (node.tagName === 'code') return '\uFFFC'
  return node.children.map(visibleText).join('')
}

function markOpening(block: MarkdownElement) {
  const text = block.children.map(visibleText).join('')
  const first = sentences?.segment(text).containing(0)?.segment ?? text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text
  let remaining = first.trimEnd().length
  if (!remaining) return
  function visit(element: MarkdownElement) {
    const children: Inline[] = []
    for (const child of element.children) {
      if (remaining > 0 && child.type === 'text') {
        children.push({type:'element', tagName:'mark', properties:{className:['reply-lead']},
          children:[{type:'text', value:child.value.slice(0, remaining)}]})
        if (child.value.length > remaining) children.push({type:'text', value:child.value.slice(remaining)})
        remaining -= child.value.length
      } else {
        if (remaining > 0 && child.type === 'element') {
          if (child.tagName === 'code') remaining--
          else visit(child)
        }
        children.push(child)
      }
    }
    element.children = children
  }
  visit(block)
}

// A leading bold label can include the colon or leave it outside the
// emphasis. Ordinary bold values later in the same line keep their color.
function markSectionLabels(block: MarkdownElement) {
  if (block.tagName === 'p' || block.tagName === 'li') {
    const [first, next] = block.children
    if (first?.type === 'element' && first.tagName === 'strong') {
      const outside = next?.type === 'text' && /^[:：]/.test(next.value)
      if (outside) {
        first.children.push({type:'text', value:next.value[0]})
        next.value = next.value.slice(1)
      }
      const label = visibleText(first).trimEnd()
      const standaloneTitle = !next && block.tagName === 'p' && !/[.!?。！？]$/.test(label)
      if (/[:：]$/.test(label) || standaloneTitle) {
        first.properties.className = ['reply-section']
      }
    }
  }
  for (const child of block.children) {
    if (child.type === 'element' && /^(ul|ol|li|p)$/.test(child.tagName)) markSectionLabels(child)
  }
}

// Run before KaTeX expands formulas. Never touch the source or debug output.
export function replyLayout({streaming, lead}: {streaming: boolean, lead: boolean}) {
  return (tree: {children: {type: string}[]}) => {
    const blocks = tree.children.filter((child): child is MarkdownElement => child.type === 'element')
    for (const block of blocks) {
      markSectionLabels(block)
      const [child] = block.children
      if (!streaming && block.tagName === 'p' && block.children.length === 1 && child.type === 'text') {
        const [first, ...rest] = replyParagraphs(child.value)
        child.value = first
        if (rest.length) tree.children.splice(tree.children.indexOf(block) + 1, 0,
          ...rest.map(value => ({...block, children:[{type:'text', value}]})))
      }
    }
    if (!lead) return
    const opening = blocks.find(block => /^(p|h[1-6]|ol|ul)$/.test(block.tagName))
    if (!opening) return
    if (opening.tagName === 'ul' || opening.tagName === 'ol') {
      const item = opening.children.find(node => node.type === 'element' && node.tagName === 'li')
      if (item?.type === 'element') markOpening(item)
    } else markOpening(opening)
  }
}
