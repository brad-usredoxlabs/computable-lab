import { Link } from 'react-router-dom'
import { tools } from './destinations'
import { useEffect, useRef } from 'react'
import './MoreTools.css'

export function MoreTools() {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    function close(event: Event) {
      if (ref.current && !ref.current.contains(event.target as Node)) ref.current.open = false
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])
  return (
    <details
      ref={ref}
      className="cl-more"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.currentTarget.open = false
          e.currentTarget.querySelector('summary')?.focus()
        }
      }}
    >
      <summary aria-label="More tools">•••</summary>
      <div>
        {tools.map(([label, path]) => (
          <Link
            key={path}
            to={path}
            onClick={() => {
              if (ref.current) ref.current.open = false
            }}
          >
            {label}
          </Link>
        ))}
      </div>
    </details>
  )
}
