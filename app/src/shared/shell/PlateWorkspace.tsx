import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelGroupHandle } from 'react-resizable-panels'
import { useProtocolSelection } from '../../event-editor/protocol/ProtocolSelectionContext'
import './PlateWorkspace.css'

type Tool = 'protocol' | 'search' | 'details'
const Tools = createContext<{ tab: Tool; open: (tool: Tool | 'ai') => void } | null>(null)
export const usePlateTools = () => useContext(Tools)

interface Layout {
  nav: number
  chat: number
  navWidth: number
  chatWidth: number
  protocol?: string
}

function readLayout(key: string, visible: boolean): Layout {
  try {
    const saved: Layout = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (saved && [saved.nav, saved.chat, saved.navWidth, saved.chatWidth].every(Number.isFinite)
        && saved.nav >= 0 && saved.chat >= 0 && saved.nav + saved.chat <= 76
        && saved.navWidth >= 12 && saved.chatWidth >= 16) return saved
  } catch { /* Storage is optional. */ }
  return { nav: visible ? 22 : 0, chat: 30, navWidth: 22, chatWidth: 30 }
}

interface Props {
  reference?: {label: string; summary?: string}
  workspaceId: string
  navPane: ReactNode
  rightPane: ReactNode
  leftPane: ReactNode
  viewerToolbar: ReactNode
  mobile: boolean
}

// The parent keys this component by workspace tab, never by visibility or step.
// Only geometry is stored here. The editor owns inspection and the chat owns its draft.
export function PlateWorkspace({ workspaceId, navPane, rightPane, leftPane, viewerToolbar, mobile, reference }: Props) {
  const key = 'cl.plate-layout:' + workspaceId
  const [layout, setLayout] = useState(() => readLayout(key, !!reference))
  const [tab, setTab] = useState<Tool>('protocol')
  const [drawer, setDrawer] = useState<'nav' | 'chat' | null>(null)
  const group = useRef<ImperativePanelGroupHandle>(null)
  const selection = useProtocolSelection()
  const protocol = selection?.protocol?.recordId
  const step = selection?.focusedStep
  const steps = selection?.steps ?? []
  const index = steps.findIndex(item => item.stepId === step?.stepId)
  const label = reference?.label ?? 'Protocol'
  const stepLabel = reference ? reference.summary : step && [
    index >= 0 ? `Step ${index + 1} of ${steps.length}` : step.ordinal ? `Step ${step.ordinal}` : '',
    step.label,
  ].filter(Boolean).join(' · ')
  const navOpen = mobile ? drawer === 'nav' : layout.nav > 0
  const chatOpen = mobile ? drawer === 'chat' : layout.chat > 0

  function show(side: 'nav' | 'chat', visible: boolean) {
    if (mobile) return setDrawer(visible ? side : null)
    // Keep the opposite pane the same width. All released space goes to the plate.
    const nav = side === 'nav' ? (visible ? Math.min(layout.navWidth, 76 - layout.chat) : 0) : layout.nav
    const chat = side === 'chat' ? (visible ? Math.min(layout.chatWidth, 76 - layout.nav) : 0) : layout.chat
    group.current?.setLayout([nav, 100 - nav - chat, chat])
  }
  function open(tool: Tool | 'ai') {
    if (tool !== 'ai') setTab(tool)
    show(tool === 'ai' ? 'chat' : 'nav', true)
  }
  useLayoutEffect(() => {
    if (protocol && protocol !== layout.protocol) {
      setLayout(previous => ({ ...previous, protocol }))
      open('protocol')
    }
  }, [protocol, layout.protocol])
  useLayoutEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(layout)) } catch { /* In-memory layout still works. */ }
  }, [key, layout])

  return <Tools.Provider value={{ tab, open }}>
    <div className="cl-workspace plate-workspace">
      <div className="plate-workspace__bar">
        <button type="button" aria-expanded={navOpen} aria-label={`${navOpen ? 'Hide' : 'Show'} ${label.toLowerCase()} pane`}
          onClick={() => show('nav', !navOpen)}>
          <span aria-hidden="true">{navOpen ? '‹' : '›'}</span> {label}
        </button>
        {!navOpen && stepLabel && <button type="button" className="plate-workspace__step" title={stepLabel}
          onClick={() => reference ? show('nav', true) : open('protocol')}>{stepLabel}</button>}
        <div className="plate-workspace__tools">{viewerToolbar}</div>
        <button type="button" aria-expanded={chatOpen} onClick={() => show('chat', !chatOpen)}>
          {chatOpen ? 'Hide chat' : 'Ask AI'} <span aria-hidden="true">{chatOpen ? '›' : '‹'}</span>
        </button>
      </div>
      {mobile ? <div className="plate-workspace__mobile">
        <div hidden={!navOpen}>{navPane}</div>
        <div hidden={!!drawer}>{leftPane}</div>
        <div hidden={!chatOpen}>{rightPane}</div>
      </div> : <PanelGroup direction="horizontal" ref={group} className="cl-workspace__panels cl-workspace__panels--three"
        onLayout={(sizes: number[]) => {
          const nav = sizes[0]!, chat = sizes[2]!
          if (sizes.length !== 3) return
          setLayout(previous => previous.nav === nav && previous.chat === chat ? previous : {
            ...previous, nav, chat, navWidth: nav || previous.navWidth, chatWidth: chat || previous.chatWidth,
          })
        }}>
        <Panel defaultSize={layout.nav} minSize={12} maxSize={45} collapsible
          className="cl-workspace__pane cl-workspace__pane--nav">{navPane}</Panel>
        <PanelResizeHandle className="cl-workspace__handle" aria-label={`Resize ${label.toLowerCase()} pane`} />
        <Panel defaultSize={100 - layout.nav - layout.chat} minSize={24}
          className="cl-workspace__pane cl-workspace__pane--action">{leftPane}</Panel>
        <PanelResizeHandle className="cl-workspace__handle" aria-label="Resize chat pane" />
        <Panel defaultSize={layout.chat} minSize={16} maxSize={52} collapsible
          className="cl-workspace__pane cl-workspace__pane--chat">{rightPane}</Panel>
      </PanelGroup>}
    </div>
  </Tools.Provider>
}
