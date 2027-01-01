import { DocumentUse } from './DocumentUse'
import { Integrity } from './Integrity'
import { Projects } from './Projects'
import { useState } from 'react'
import { Studio, History } from './Studio'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { AppShell, NavLinks } from '../shared/shell'
import { GroupMembershipSection } from '../shell/settings'
import { PermissionsSection } from '../components/settings/PermissionsSection'
import { OwnershipPolicySection } from '../components/settings/OwnershipPolicySection'
import { LabControls } from './LabControls'
import { Access, Overview, Training, useWorkspace } from './Access'
import './governance.css'

const views = {
  overview: 'Overview',
  controls: 'Scientific controls',
  sharing: 'Ownership & sharing',
  people: 'People & groups',
  roles: 'Roles & lifecycles',
  training: 'Training & calibration',
  policies: 'Policy studio',
  history: 'Review & history',
  library: 'Document use',
  integrity: 'Document integrity',
  projects: 'Project oversight',
  access: 'My access',
}

export default function Governance({ personal = false }: { personal?: boolean }) {
  const { section } = useParams()
  const tab = personal
    ? 'access'
    : section && Object.prototype.hasOwnProperty.call(views, section)
      ? (section as keyof typeof views)
      : 'overview'
  const [epoch, reload] = useState(0)
  const navigate = useNavigate()
  const refresh = () => {
    reload((v) => v + 1)
    navigate('/governance/history')
  }
  const { data, error } = useWorkspace(epoch)
  return (
    <AppShell brand="Quality & Governance" topbarRight={<NavLinks />}>
      <div className="gov">
        <div className="gov-layout">
          <nav aria-label="Quality and governance">
            <div className="gov-kicker">Governance</div>
            {Object.entries(views).map(([key, label]) => (
              <Link
                key={key}
                aria-current={tab === key ? 'page' : undefined}
                to={key === 'access' ? '/my-access' : '/governance/' + key}
              >
                {label}
              </Link>
            ))}
            <Link to="/settings">Server settings ↗</Link>
          </nav>
          <main key={tab}>
            <div className="gov-between">
              <h1>{views[tab]}</h1>
              <button onClick={() => reload((v) => v + 1)}>Refresh</button>
            </div>
            {data && tab === 'policies' && <Studio data={data} refresh={refresh} />}
            {data && tab === 'history' && <History data={data} refresh={refresh} />}
            {data && tab === 'library' && <DocumentUse key={epoch} workspace={data} />}
            {data && tab === 'integrity' && <Integrity key={epoch} />}
            {error && <p role="alert">{error}</p>}
            {!data && !error && <p role="status">Checking access…</p>}
            {data && tab === 'overview' && <Overview data={data} />}
            {data && tab === 'training' && <Training data={data} />}
            {data && tab === 'projects' && <Projects data={data} />}
            {data && tab === 'access' && <Access data={data} />}
            {tab === 'controls' && (
              <>
                <section>
                  <h2>Lab enforcement baseline</h2>
                  <p>
                    This legacy lab setting applies immediately. Use{' '}
                    <Link to="/governance/policies">Policy studio</Link> to propose additional run controls with
                    independent review.
                  </p>
                  <LabControls onChanged={() => reload((v) => v + 1)} />
                </section>
                {data && (
                  <section>
                    <h2>Readiness and authoring rules</h2>
                    <p>
                      Only the training, authorization and calibration checks are evaluated at run start. Other
                      settings apply to their respective workflows.
                    </p>
                    <div style={{ overflowX: 'auto' }}>
                      <table>
                        <thead>
                          <tr>
                            <th>Requirement</th>
                            {data.bundles.map((b) => (
                              <th key={b.id}>
                                {b.label}
                                {b.id === data.bundle ? ' · active' : ''}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {Object.keys(data.bundles[0]?.settings ?? {}).map((k) => (
                            <tr key={k}>
                              <td>{k.replace(/([A-Z])/g, ' $1')}</td>
                              {data.bundles.map((b) => (
                                <td key={b.id}>{b.settings[k]}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
              </>
            )}
            {tab === 'people' && (
              <section>
                <GroupMembershipSection />
              </section>
            )}
            {tab === 'roles' && (
              <section>
                <PermissionsSection />
              </section>
            )}
            {tab === 'sharing' && (
              <section>
                <h2>Creation defaults</h2>
                <p>
                  New records retain creator attribution. For project rules and required read access use{' '}
                  <Link to="/governance/policies">Policy studio</Link>.
                </p>
                <OwnershipPolicySection />
              </section>
            )}
          </main>
        </div>
      </div>
    </AppShell>
  )
}
