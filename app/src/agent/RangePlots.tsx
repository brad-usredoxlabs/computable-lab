import { Link } from 'react-router-dom'

export function RangePlots({
  text,
  fallback = null,
}: {
  text?: string | undefined
  fallback?: React.ReactNode
}) {
  if (!text?.startsWith('{') || !text.includes('"rangePlot"')) return fallback
  try {
    const { rows } = JSON.parse(text)
    if (!Array.isArray(rows) || !rows.length) return fallback
    return (
      <>
        {rows.map(({ rangePlot, scientific, interval }, i) => {
          const { label, chart, caption } = rangePlot
          if (![label, chart, caption, interval].every((v) => typeof v === 'string')) throw Error()
          return (
            <figure key={i} style={{ margin: '0.75em 0' }}>
              <strong>{label}</strong>
              <pre aria-hidden="true" style={{ whiteSpace: 'pre' }}>
                {chart}
              </pre>
              <figcaption>
                {caption}
                <br />
                <Link to={'/record/' + encodeURIComponent(interval)}>Range source</Link>
                {scientific.evidence.map(
                  ({ id }: { id: string }) =>
                    typeof id === 'string' && (
                      <span key={id}>
                        {' '}
                        · <Link to={'/record/' + encodeURIComponent(id)}>{id}</Link>
                      </span>
                    ),
                )}
              </figcaption>
            </figure>
          )
        })}
      </>
    )
  } catch {
    return fallback
  }
}
