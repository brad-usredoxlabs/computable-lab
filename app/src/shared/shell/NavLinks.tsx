import { destinations } from './destinations'
import { MoreTools } from './MoreTools'
import { Link } from 'react-router-dom'
import { UserSwitcher } from './UserSwitcher'

export function NavLinks() {
  return (
    <div className="topbar__right-group" style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
      <nav className="topbar__nav" aria-label="Primary navigation">
        {destinations.map(d => <Link key={d.id} to={d.path}>{d.label}</Link>)}
        <MoreTools />
      </nav>
      <UserSwitcher />
    </div>
  )
}
