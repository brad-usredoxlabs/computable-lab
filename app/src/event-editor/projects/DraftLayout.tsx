import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { alphaRowLabels } from '../../types/labware'
import type { AiAgentResult } from '../../types/ai'
import type { EventEditorPreview } from '../EventEditorContext'
import { useDraftMixture } from './DraftMixture'
import { draftPlate, type DraftSource } from './cllPlate'
import './DraftLayout.css'

type Container = NonNullable<NonNullable<AiAgentResult['requirementsReview']>['containers']>[number]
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
export function proposedGrid(label: string) {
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
              }}
            />
          </label>
        ))}
      </div>
      {valid ? (
        <span>
          {selected.size} of {grid.size} positions referenced
        </span>
      ) : (
        <p>Which grid fits this container? Choose a layout to show it on the deck.</p>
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

type Owner = { study: string | undefined; conversationId?: string; taskId?: string }
const emptyContainers: Container[] = []
type Projection = Owner & {
  savedMapId?: string
  cllDesign?: AiAgentResult['cllDesign']
  messageId?: string
  requirements?: AiAgentResult['requirementsReview']
  identity: string
  containers: Container[]
}
type LayoutProps = Omit<Projection, 'cllDesign' | 'containers'> &
  (
    | { containers: Container[]; onRevise: (text: string) => void; cllDesign?: never }
    | { cllDesign: NonNullable<Projection['cllDesign']>; containers?: never; onRevise?: never }
  )
type Review = Projection & { past: Draft[][]; future: Draft[][]; drafts: Draft[] }
export const designTabId = 'conversation-design'
export type Deck = {
  mixture: ReturnType<typeof useDraftMixture>
  review: Review
  undo: () => void
  redo: () => void
  study: string
  identity: string
  preview: EventEditorPreview
  dismiss: () => void
}
const ActiveDeck = createContext<Deck | null>(null)
export function useConversationDeck(study?: string) {
  const deck = useContext(ActiveDeck)
  return deck?.study === study ? deck : null
}

// This projection is visible only inside the design viewer. It never enters
// editor history, adoption, the graph serializer or the execution surface.
function designPreview({
  containers,
  drafts,
  cllDesign,
}: Pick<Review, 'containers' | 'drafts' | 'cllDesign'>, mixture?: DraftSource): EventEditorPreview {
  const preview: EventEditorPreview = {
    previewLabwares: {},
    previewPlacements: [],
    previewEvents: [],
    designReferences: {},
  }
  function addPlate(labwareId: string, name: string, rows: number, columns: number) {
    const rowLabels = alphaRowLabels(rows),
      columnLabels = Array.from({ length: columns }, (_, n) => String(n + 1))
    preview.previewLabwares[labwareId] = {
      labwareId,
      name,
      labwareType: 'definition',
      addressing: { type: 'grid', rows, columns, rowLabels, columnLabels },
      geometry: {},
    }
    const n = preview.previewPlacements.length
    preview.previewPlacements.push({
      labwareId,
      placementId: labwareId,
      orientation: 'landscape',
      location: {
        kind: 'lawn',
        surfaceId: 'primary',
        xMm: 32 + (n % 4) * 280,
        yMm: 32 + Math.floor(n / 4) * 200,
      },
    })
    return new Set(rowLabels.flatMap((r) => columnLabels.map((c) => r + c)))
  }
  if (cllDesign) {
    const plate = draftPlate(cllDesign, mixture)
    if (plate) {
      addPlate('design-cll', plate.name, plate.rows, plate.columns)
      preview.designReferences!['design-cll'] = plate.reference
    }
    return preview
  }
  drafts.forEach((draft, i) => {
    if (!validGrid(draft)) return
    const labwareId = 'design-' + i
    const container = containers[i]!
    const positions = addPlate(
      labwareId,
      draft.name.trim() || container.label,
      Number(draft.rows),
      Number(draft.columns),
    )
    preview.designReferences![labwareId] = {
      wells: new Set(container.mentions.flatMap((m) => m.positions).filter((p) => positions.has(p))),
      contents: [...new Set(draft.contents.map((s) => s.trim()).filter(Boolean))],
    }
  })
  return preview
}

type Controls = {
  review?: Review
  attach: (value: Projection) => () => void
  edit: (i: number, value: Draft) => void
  show: (owner: Owner) => void
}
const DraftControls = createContext<Controls | null>(null)

export function ConversationDraftHost({ children }: { children: ReactNode }) {
  const [review, setReview] = useState<Review>()
  const [attached, setAttached] = useState(false)
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const path = location.pathname
  const priorPath = useRef(path)
  const presented = useRef<string>()
  const attach = useCallback<Controls['attach']>((value) => {
    setReview((old) =>
      old?.identity === value.identity
        ? old.savedMapId === value.savedMapId ? old : { ...old, savedMapId: value.savedMapId }
        : { ...value, past: [], future: [], drafts: value.containers.map(initial) },
    )
    setAttached(true)
    return () => setAttached(false)
  }, [])
  const edit = useCallback<Controls['edit']>(
    (index, draft) =>
      setReview(
        (old) =>
          old && {
            ...old,
            past: [...old.past.slice(-49), old.drafts],
            future: [],
            drafts: old.drafts.map((d, i) => (i === index ? draft : d)),
          },
      ),
    [],
  )
  const undo = useCallback(
    () =>
      setReview((old) =>
        old?.past.length
          ? {
              ...old,
              drafts: old.past.at(-1)!,
              past: old.past.slice(0, -1),
              future: [old.drafts, ...old.future],
            }
          : old,
      ),
    [],
  )
  const redo = useCallback(
    () =>
      setReview((old) =>
        old?.future.length
          ? {
              ...old,
              drafts: old.future[0]!,
              past: [...old.past, old.drafts],
              future: old.future.slice(1),
            }
          : old,
      ),
    [],
  )
  const dismiss = useCallback(() => setOpen(false), [])
  const show = useCallback(
    ({ study, conversationId, taskId }: Owner) => {
      if (!study) return
      const project = '/project/' + encodeURIComponent(study)
      setOpen(true)
      if (path !== project) {
        const keep = new URLSearchParams()
        if (conversationId && taskId) {
          keep.set('agentConversation', conversationId)
          keep.set('agentTask', taskId)
        }
        navigate({ pathname: project, search: keep.toString() })
      }
    },
    [path, navigate],
  )
  useLayoutEffect(() => {
    if (path !== priorPath.current && path !== '/project/' + review?.study) dismiss()
    priorPath.current = path
    if (!attached || !review?.study || presented.current === review.identity) return
    presented.current = review.identity
    // A stale chat on a different project's route cannot take over its pane.
    if (path.startsWith('/project/') && path.split('/')[2] !== review.study) return
    show(review)
  }, [attached, review, path, dismiss, show])
  const mixture = useDraftMixture(attached && open ? review?.cllDesign : undefined, proposedGrid, review?.savedMapId)
  const deck = useMemo(
    () =>
      attached && open && review?.study && path === '/project/' + review.study
        ? {
            review,
            undo,
            redo,
            identity: review.identity,
            study: review.study,
            mixture,
            preview: designPreview(review, mixture),
            dismiss,
          }
        : null,
    [review, attached, open, path, dismiss, undo, redo, mixture],
  )
  return (
    <DraftControls.Provider value={{ review, attach, edit, show }}>
      <ActiveDeck.Provider value={deck}>{children}</ActiveDeck.Provider>
    </DraftControls.Provider>
  )
}

// Only legacy container drafts expose local corrections. CLL revisions come from the compiler.
export function DraftLayout({
  identity,
  containers = emptyContainers,
  cllDesign,
  savedMapId,
  requirements,
  messageId,
  study,
  conversationId,
  taskId,
  onRevise,
}: LayoutProps) {
  const controls = useContext(DraftControls)
  const attach = controls?.attach
  const deck = useConversationDeck(study)
  useLayoutEffect(() => {
    if (!attach || !study || !/^STU-[A-Za-z0-9_-]+$/.test(study)) return
    return attach({ identity, containers, cllDesign, savedMapId, requirements, messageId, study, conversationId, taskId })
  }, [attach, identity, study, containers, cllDesign, savedMapId, requirements, messageId, conversationId, taskId])
  if (!controls || !study || controls.review?.identity !== identity) return null
  const drafts = controls.review.drafts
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
    <div className="draft-layout">
      <button type="button" onClick={() => (deck ? deck.dismiss() : controls.show(controls.review!))}>
        {deck ? 'Back to project' : 'Show draft layout'}
      </button>
      {!cllDesign && <details key={identity} open={containers.some((c) => !validGrid(initial(c)))}>
        <summary>Review containers and contents ({containers.length})</summary>
        <div className="draft-layout__cards">
          {containers.map((container, i) => (
            <ContainerCard
              key={container.id}
              container={container}
              draft={drafts[i]!}
              change={(value) => controls.edit(i, value)}
            />
          ))}
        </div>
        <footer>
          <span>Temporary edits. Send corrections for compiler review.</span>
          <button
            type="button"
            disabled={!corrections.length || invalid}
            onClick={() =>
              onRevise?.(['Revise the planning draft with these corrections.', ...corrections].join('\n'))
            }
          >
            Add corrections to chat
          </button>
        </footer>
      </details>}
    </div>
  )
}
