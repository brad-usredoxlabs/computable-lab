import { Link } from 'react-router-dom'
import { useSurfaceChatSession } from '../../src/agent/SurfaceChatSessionContext'
import { DraftLayout } from '../../src/event-editor/projects/DraftLayout'
import { useSurfaceRegistry } from '../../src/shared/surfaces/registry'
const containers = [
  {
    id: 'plate',
    label: '96-well plate',
    mentions: [
      {
        actionIndex: 0,
        action: 'transfer',
        role: 'target' as const,
        contents: 'Blue',
        positions: ['A1'],
        unresolved: [],
      },
      { actionIndex: 1, action: 'read', role: 'target' as const, positions: ['C3'], unresolved: [] },
    ],
  },
]

export function HarnessChatPane() {
  const session = useSurfaceChatSession()!
  const registry = useSurfaceRegistry()
  return (
    <aside>
      <button onClick={() => session.session.chat.sendPrompt('Inspect my draft')}>
        Inspect draft context
      </button>
      <textarea
        aria-label="Message"
        value={session.prompt}
        onChange={(e) => session.setPrompt(e.target.value)}
      />
      <DraftLayout
        identity="review"
        messageId="review-one"
        requirements={{
          operation: 'project-preview',
          intendedUse: 'design',
          requirements: [
            {
              label: 'Shelf plate',
              domain: 'labware',
              reason: 'unknown-noun',
              rule: 'unresolved-inventory-identity',
              requiredFor: 'inventory-binding',
            },
          ],
        }}
        containers={containers}
        study="STU-demo"
        onRevise={(text) => session.setPrompt((prev) => prev + '\n' + text)}
      />
      <button
        disabled={!registry?.length}
        onClick={() =>
          session.session.flow.handleAgentAction({
            action: 'open-surface',
            surface: 'project',
            target: { kind: 'record', type: 'study', id: 'STU-demo' },
          })
        }
      >
        Deliver AI action
      </button>
      <Link to="/settings">Settings</Link>
    </aside>
  )
}
