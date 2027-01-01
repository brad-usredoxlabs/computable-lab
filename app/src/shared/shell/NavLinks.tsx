/**
 * NavLinks — the endpoint nav rendered in every AppShell top bar.
 *
 * Phase 7 removed the Settings link: Settings, Theme, and About all live
 * in the brand menu now (top-left brand click). The legacy Protocols
 * (IDE/Builder) link was removed with the protocol-spine consolidation:
 * the canonical protocol surfaces live inside runs (run workspace rail,
 * protocol library surface) and the project workspace; `/protocols`
 * itself remains a readable deep-link route (LegacyModeRedirect).
 */

import { Link } from 'react-router-dom'
import { UserSwitcher } from './UserSwitcher'

export function NavLinks() {
  return (
    <div className="topbar__right-group" style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
      <nav className="topbar__nav" aria-label="Primary navigation">
        <Link to="/browser">Browser</Link>
        <Link to="/event-editor">Event Editor</Link>
        <Link to="/literature">Literature</Link>
      </nav>
      <UserSwitcher />
    </div>
  )
}
