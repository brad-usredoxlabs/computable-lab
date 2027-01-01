import { useOptionalCurrentUser } from '../shared/identity/CurrentUserProvider'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { request } from '../shared/api/client'
import './workspace.css'

export function WorkspaceBell() {
  const user = useOptionalCurrentUser()?.currentUserId
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!user) return
    let live = true,
      generation = 0
    function refresh() {
      if (document.hidden) return
      const current = ++generation
      void request<{ count: number }>('/workspace/unread')
        .then((v) => {
          if (live && current === generation) setCount(v.count || 0)
        })
        .catch(() => {
          if (live) setCount(0)
        })
    }
    refresh()
    const timer = setInterval(refresh, 15000)
    window.addEventListener('workspace-change', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('workspace-change', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [user])
  return (
    <Link
      to={count ? '/workspace?view=Notifications' : '/workspace'}
      className="ws-bell"
      title="My workspace"
      aria-label={'My workspace, ' + count + ' unread notifications'}
    >
      <svg
        width="19"
        height="19"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 9a6 6 0 0 1 12 0c0 6 2 6 2 8H4c0-2 2-2 2-8ZM10 20q2 2 4 0M12 2v1" />
      </svg>
      {!!count && <b>{count > 99 ? '99+' : count}</b>}
    </Link>
  )
}
