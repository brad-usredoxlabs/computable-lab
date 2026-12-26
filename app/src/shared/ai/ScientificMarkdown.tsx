import { ambiguousNames, replyLayout, replyProse } from './ReplyProse'
import { Children, Fragment, memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { copyPlainText } from '../copyPlainText'
import './ScientificMarkdown.css'

function Copy({ text, label }: { text: string, label: string }) {
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(''), 2000)
    return () => clearTimeout(timer)
  }, [status])
  return <button type="button" className="sci-copy" onClick={async () =>
    setStatus(await copyPlainText(text) ? 'Copied' : 'Copy failed')
  }>{status || label}</button>
}

function CodeBlock({ code, lang, streaming }: { code: string, lang: string, streaming?: boolean }) {
  const [colored, setColored] = useState<ReactNode>()
  useEffect(() => {
    setColored(undefined)
    if (streaming || !lang || code.length > 20000) return
    let active = true
    import('./highlight').then(mod => mod.highlight(code, lang)).then(lines => {
      if (active && lines) setColored(lines.map((line, i) => <Fragment key={i}>
        {i > 0 && '\n'}{line.map((token, j) =>
          <span key={j} style={{color: token.color}}>{token.content}</span>)}
      </Fragment>))
    }).catch(() => { /* Plain code remains readable if a grammar cannot load. */ })
    return () => { active = false }
  }, [code, lang, streaming])
  return <div className="sci-code">
    <div>{lang}<Copy text={code} label="Copy code"/></div>
    <pre><code>{colored ?? code}</code></pre>
  </div>
}

type Props = {
  text: string
  streaming?: boolean
  copy?: boolean
  reply?: boolean
  lead?: boolean
  renderText?: (text: string) => ReactNode
}

export const ScientificMarkdown = memo(function ScientificMarkdown({ text, streaming, copy, reply, lead = true, renderText }: Props) {
  const replyText = reply ? text : ''
  const components = useMemo<Components>(() => {
    // Only decorate prose. Keep literal code, math and link labels intact.
    const ambiguous = ambiguousNames(replyText)
    const decorate = reply ? (part: string) => replyProse(part, ambiguous, renderText) : renderText
    const prose = (children: ReactNode) => decorate
      ? Children.map(children, child => typeof child === 'string' ? decorate(child) : child)
      : children
    return {
      mark: ({children}) => <span className="reply-lead">{prose(children)}</span>,
      p: ({children}) => <p>{prose(children)}</p>,
      li: ({children, className}) => <li className={className}>{prose(children)}</li>,
      strong: ({children, className}) => <strong className={className}>{prose(children)}</strong>,
      em: ({children}) => <em>{prose(children)}</em>,
      td: ({children, style}) => <td style={style}>{prose(children)}</td>,
      th: ({children, style}) => <th style={style}>{prose(children)}</th>,
      table: ({children}) => <div className="sci-table"><table>{children}</table></div>,
      img: ({alt}) => <>{alt}</>,
      a: ({href, children}) => {
        const url = href && URL.canParse(href) ? new URL(href) : null
        if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return <>{children}</>
        return <a href={url.href} title={url.host} target="_blank" rel="noopener noreferrer">{children}</a>
      },
      pre: ({node, children}) => {
        const element = node?.children[0]
        if (element?.type !== 'element' || element.tagName !== 'code') return <pre>{children}</pre>
        const lang = /language-([\w+-]+)/.exec(String(element.properties.className))?.[1]?.toLowerCase() ?? ''
        const code = element.children.map(c => c.type === 'text' ? c.value : '').join('').replace(/\n$/, '')
        return <CodeBlock lang={lang} code={code} streaming={streaming}/>
      },
    }
  }, [renderText, streaming, reply, replyText])

  return <div className="scientific-markdown" data-reply={reply}>
    <Markdown remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[
        ...(reply ? [() => replyLayout({streaming: !!streaming, lead})] : []),
        [rehypeKatex, {trust: false, maxExpand: 300, maxSize: 12}]]}
      components={components}>{text}</Markdown>
    {copy && !streaming && text && <Copy text={text} label="Copy reply"/>}
  </div>
})
