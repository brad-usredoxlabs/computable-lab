import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { alphaRowLabels } from '../../types/labware'
import type { AiAgentResult } from '../../types/ai'
import { WellGrid } from '../focus/WellGrid'
import './DraftLayout.css'

type Container = NonNullable<NonNullable<AiAgentResult['requirementsReview']>['containers']>[number]
export const DraftStage = createContext<HTMLDivElement | null>(null)
const grids = [
  [1, 1],
  [2, 3],
  [3, 4],
  [4, 6],
  [6, 8],
  [8, 12],
  [16, 24],
  [32, 48],
] as const

// Never infer a plate format from the largest referenced position.
function proposedGrid(label: string) {
  const sizes = new Set<string>()
  for (const [, r, c] of label.matchAll(/\b(\d+)\s*[×x]\s*(\d+)\b/gi)) sizes.add(r + 'x' + c)
  for (const [, count] of label.matchAll(/\b(\d+)[ -]?(?:well|position)s?\b/gi)) {
    const grid = grids.find(([r, c]) => r * c === Number(count))
    if (!grid) return ''
    sizes.add(grid.join('x'))
  }
  return sizes.size === 1 ? ([...sizes][0] ?? '') : ''
}

function initial(container: Container) {
  const [rows = '', columns = ''] = proposedGrid(container.label).split('x')
  return { name: container.label, rows, columns, contents: container.mentions.map((m) => m.contents ?? '') }
}
type Draft = ReturnType<typeof initial>

function validGrid({ rows, columns }: Draft) {
  return /^[1-9]\d?$/.test(rows) && /^[1-9]\d?$/.test(columns) && +rows <= 32 && +columns <= 48
}

function ContainerCard({
  container,
  draft,
  change,
}: {
  container: Container
  draft: Draft
  change: (value: Draft) => void
}) {
  const [focus, setFocus] = useState<string | null>(null)
  const { name, rows, columns, contents } = draft
  const valid = validGrid(draft)
  const rowLabels = alphaRowLabels(valid ? Number(rows) : 0)
  const columnLabels = Array.from({ length: valid ? Number(columns) : 0 }, (_, i) => String(i + 1))
  const grid = new Set(rowLabels.flatMap((row) => columnLabels.map((col) => row + col)))
  const selected = new Set(container.mentions.flatMap((m) => m.positions).filter((w) => grid.has(w)))
  const shape = rows + 'x' + columns
  const roles = [
    ...new Set(
      container.mentions.map((m) =>
        m.role === 'target' ? 'Destination' : m.role === 'source' ? 'Source' : 'Container',
      ),
    ),
  ]
  return (
    <article aria-label={container.label}>
      <label>
        {roles.join(' / ')}
        <input value={name} onChange={(e) => change({ ...draft, name: e.target.value })} />
      </label>
      <div className="draft-layout__line">
        <label>
          Layout
          <select
            value={grids.some((g) => g.join('x') === shape) ? shape : ''}
            onChange={(e) => {
              const [rows = '', columns = ''] = e.target.value.split('x')
              change({ ...draft, rows, columns })
              setFocus(null)
            }}
          >
            <option value="">Custom grid</option>
            {grids.map(([r, c]) => (
              <option key={r} value={r + 'x' + c}>
                {r * c} positions · {r} × {c}
              </option>
            ))}
          </select>
        </label>
        {(['rows', 'columns'] as const).map((key) => (
          <label key={key}>
            {key === 'rows' ? 'Rows' : 'Columns'}
            <input
              type="number"
              min={1}
              max={key === 'rows' ? 32 : 48}
              value={draft[key]}
              onChange={(e) => {
                change({ ...draft, [key]: e.target.value })
                setFocus(null)
              }}
            />
          </label>
        ))}
      </div>
      {valid ? (
        <div className="draft-layout__figure">
          <WellGrid
            labware={{ labwareType: 'schematic', addressing: { type: 'grid', rowLabels, columnLabels } }}
            orientation="landscape"
            size={Math.min(860, Math.max(200, Number(columns) * 48))}
            hoveredWellId={focus}
            selectedWellIds={new Set()}
            previewWellIds={selected}
            onWellInspect={setFocus}
            onWellClick={setFocus}
            onHover={(id) => {
              if (id) setFocus(id)
            }}
          />
          <div aria-live="polite">
            {focus
              ? focus + ' · ' + (selected.has(focus) ? 'Referenced in the draft' : 'Unassigned')
              : selected.size + ' of ' + grid.size + ' positions referenced'}
          </div>
        </div>
      ) : (
        <p>Which grid fits this container? Choose a layout or enter up to 32 rows and 48 columns.</p>
      )}
      {container.mentions.map((m, i) => {
        const outside = valid ? m.positions.filter((w) => !grid.has(w)) : []
        return (
          <div className="draft-layout__mention" key={m.actionIndex + '-' + m.role}>
            <strong>
              Step {m.actionIndex + 1} · {m.action.replaceAll('_', ' ')} · {m.role}
            </strong>
            <label>
              Contents
              <input
                placeholder="Unspecified"
                value={contents[i]}
                onChange={(e) =>
                  change({ ...draft, contents: contents.map((v, j) => (i === j ? e.target.value : v)) })
                }
              />
            </label>
            {m.positions.length ? 'Referenced positions · ' + m.positions.join(', ') : 'Positions unassigned'}
            {!!outside.length && <p role="alert">Outside this grid · {outside.join(', ')}</p>}
            {!!m.unresolved.length && <p>Needs clarification · {m.unresolved.join(', ')}</p>}
          </div>
        )
      })}
    </article>
  )
}

type Projection = {
  identity: string
  containers: Container[]
  study: string | undefined
  onRevise: (text: string) => void
}
type Attachment = Projection & { stage: HTMLDivElement; control: HTMLSpanElement }
const AttachDraft = createContext<((value: Attachment) => () => void) | null>(null)

// One editor per tab, above the router outlets. Only a live, eligible chat
// may attach its controls and main pane. Detaching preserves unsent edits.
export function ConversationDraftHost({ children }: { children: ReactNode }) {
  const [projection, setProjection] = useState<{
    identity: string
    containers: Container[]
    value?: Attachment
  }>()
  const [attach] = useState(() => (value: Attachment) => {
    setProjection({ identity: value.identity, containers: value.containers, value })
    return () =>
      setProjection((old) =>
        old?.value === value ? { identity: value.identity, containers: value.containers } : old,
      )
  })
  return (
    <AttachDraft.Provider value={attach}>
      {children}
      {projection && (
        <DraftEditor
          key={projection.identity}
          initialContainers={projection.containers}
          attachment={projection.value}
        />
      )}
    </AttachDraft.Provider>
  )
}

export function DraftLayout({ identity, containers, study, onRevise }: Projection) {
  const stage = useContext(DraftStage)
  const attach = useContext(AttachDraft)
  const control = useRef<HTMLSpanElement>(null)
  const revise = useRef(onRevise)
  useLayoutEffect(() => {
    revise.current = onRevise
  }, [onRevise])
  useLayoutEffect(() => {
    if (!attach || !stage || !study || stage.dataset.study !== study || !control.current) return
    return attach({
      identity,
      containers,
      study,
      stage,
      control: control.current,
      onRevise: (text) => revise.current(text),
    })
  }, [attach, identity, containers, study, stage])
  return <span ref={control} />
}

function DraftEditor({
  initialContainers,
  attachment,
}: {
  initialContainers: Container[]
  attachment: Attachment | undefined
}) {
  const location = useLocation()
  const workspace = JSON.stringify([location.pathname, new URLSearchParams(location.search).get('wsa')])
  const [open, setOpen] = useState(true)
  const [drafts, setDrafts] = useState(() => initialContainers.map(initial))
  const previous = useRef(workspace)
  useLayoutEffect(() => {
    if (previous.current !== workspace) setOpen(false)
    previous.current = workspace
  }, [workspace])
  if (!attachment) return null
  const { containers, stage, control, onRevise } = attachment
  const corrections = containers.flatMap((container, i) => {
    const draft = drafts[i]!
    const original = initial(container)
    const changes = []
    if (draft.name !== original.name) changes.push('container name ' + JSON.stringify(draft.name))
    if (draft.rows !== original.rows || draft.columns !== original.columns)
      changes.push('grid ' + draft.rows + ' × ' + draft.columns)
    container.mentions.forEach((m, j) => {
      if (draft.contents[j] !== original.contents[j])
        changes.push(
          'step ' + (m.actionIndex + 1) + ' ' + m.role + ' contents ' + JSON.stringify(draft.contents[j]),
        )
    })
    return changes.length ? [JSON.stringify(container.label) + ' — ' + changes.join(', ')] : []
  })
  const invalid = drafts.some(
    (d, i) =>
      !d.name.trim() ||
      (!validGrid(d) &&
        (d.rows !== initial(containers[i]!).rows || d.columns !== initial(containers[i]!).columns)),
  )
  return (
    <>
      {createPortal(
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? 'Hide draft layout' : 'Show draft layout'}
        </button>,
        control,
      )}
      {open &&
        createPortal(
          <section className="draft-layout" aria-label="Draft plate layout">
            <header>
              <strong>Plate layout · Draft</strong>
              <button type="button" onClick={() => setOpen(false)}>
                {stage.dataset.workspace ? 'Back to workspace' : 'Back to project'}
              </button>
            </header>
            <p>
              Highlighted positions are draft references. Blank positions are unassigned. No inventory matches
              or events have been saved by this view.
            </p>
            <div className="draft-layout__cards">
              {containers.map((container, i) => (
                <ContainerCard
                  key={container.id}
                  container={container}
                  draft={drafts[i]!}
                  change={(value) => setDrafts((prev) => prev.map((d, j) => (j === i ? value : d)))}
                />
              ))}
            </div>
            <footer>
              <span>Edits are temporary. Send corrections in chat for a new compiler review.</span>
              <button
                type="button"
                disabled={!corrections.length || invalid}
                onClick={() =>
                  onRevise(['Revise the planning draft with these corrections.', ...corrections].join('\\n'))
                }
              >
                Add corrections to chat
              </button>
            </footer>
          </section>,
          stage,
        )}
    </>
  )
}
