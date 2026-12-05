/**
 * `/literature` — legacy standalone route.
 *
 * Body content + AI provider was extracted to `LiteratureBody` so the
 * project workspace can embed it inline (view modes inside a project).
 * `/literature` now redirects into the workspace shell; this wrapper
 * stays only for one-release backward-compat with bookmarks reached
 * BEFORE the redirect runs.
 */

import { useLocation, useSearchParams } from 'react-router-dom'
import { AppShell, NavLinks } from '../shared/shell'
import { Slot } from '../extensions'
import { LiteratureBody } from './LiteratureBody'
import { TaskJourneyMap } from '../journeys/TaskJourneyMap'

export function LiteraturePage() {
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  // Paper Intake may project a single current milestone; the shared compact map
  // renders it as one dot with a visible label and never collapses it.
  const paperIntake = pathname === '/literature/paper-intake' || params.get('view') === 'claims'
  return (
    <AppShell
      brand="Literature"
      topbarRight={<NavLinks />}
      journeyMap={paperIntake ? <TaskJourneyMap compactSingleStep /> : undefined}
    >
      <LiteratureBody />
      <Slot name="chat.panel.literature" />
    </AppShell>
  )
}

export default LiteraturePage
