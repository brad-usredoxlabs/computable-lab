import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { OpenTabsProvider, useOpenTabs } from '../shell/OpenTabsContext'
import { sessionFromYaml, sessionToYaml } from './sessionYaml'

const { getSession, putSession } = vi.hoisted(() => ({ getSession: vi.fn(), putSession: vi.fn() }))
vi.mock('../api/client', () => ({ apiClient: { getSession, putSession } }))
const { useSessionSync } = await import('./useSessionSync')
const wrapper = ({ children }: { children: ReactNode }) => createElement(OpenTabsProvider, null, children)
const tab = { id: 'run:RUN-1', kind: 'run', runId: 'RUN-1', title: 'Current run' }
const row = (tabs: unknown[], activeTabId = 'run:RUN-1', updatedAt = '2026-11-19T12:00:00Z') => ({ session: { version: 1, userId: 'default', tabs, activeTabId, updatedAt } })
const flush = () => act(async () => { await Promise.resolve() })
const advance = (ms = 600) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
function mount(skipBootPull = false, canAdopt = true) {
  const onAdopt = vi.fn()
  const hook = renderHook(() => { useSessionSync({ skipBootPull, onAdopt, canAdopt }); return useOpenTabs() }, { wrapper })
  return { ...hook, onAdopt }
}
function seed(id = tab.id) {
  const localTab = { ...tab, id }
  window.localStorage.setItem('cl-open-tabs', JSON.stringify({ tabs: [{ tab: localTab, activeRightPaneMode: 'ai', breadcrumb: [], contentHistory: [{ id: 'splash:previous', kind: 'splash', title: 'Previous' }, localTab], contentCursor: 1 }], activeTabId: id, history: ['splash:previous', id], historyCursor: 1 }))
}
beforeEach(() => {
  vi.useFakeTimers(); window.localStorage.clear(); getSession.mockReset(); putSession.mockReset()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  putSession.mockResolvedValue(row([], tab.id, '2026-11-19T11:00:00Z'))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('quiet workspace checks on browser focus', () => {
  it('acknowledges an identical saved workspace at boot without echoing a PUT or lowering its clock',async()=>{
    seed();window.localStorage.setItem('cl-open-tabs:lastPushedAt','2026-11-19T13:00:00Z')
    getSession.mockResolvedValue(row([{kind:'run',runId:'RUN-1',title:'Current run',activeRightPaneMode:'ai'}]))
    const hook=mount();await flush();await advance()
    expect(putSession).not.toHaveBeenCalled()
    expect(hook.onAdopt).not.toHaveBeenCalled()
    expect(window.localStorage.getItem('cl-open-tabs:lastPushedAt')).toBe('2026-11-19T13:00:00Z')
  })
  it('flushes a pending workspace change when the device leaves the page',async()=>{
    seed();const hook=mount(true);await advance()
    act(()=>hook.result.current.openTab({id:'run:RUN-local',kind:'run',runId:'RUN-local',title:'Latest'}))
    act(()=>window.dispatchEvent(new Event('pagehide')))
    expect(putSession.mock.lastCall).toEqual([expect.objectContaining({activeTabId:'run:RUN-local'}),{keepalive:true}])
  })
  it('does not switch workspaces during a local assistant response',async()=>{
    seed();const hook=mount(true,false);await advance()
    act(()=>window.dispatchEvent(new Event('focus')))
    expect(getSession).not.toHaveBeenCalled()
    expect(hook.result.current.state.activeTabId).toBe(tab.id)
  })
  it('waits for a delayed startup read before pushing a stale local cache', async () => {
    seed()
    let finish!: (value: ReturnType<typeof row>) => void
    getSession.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const hook = mount()
    await advance(1200)
    expect(putSession).not.toHaveBeenCalled()
    await act(async () => { finish(row([{ kind: 'run', runId: 'RUN-2', title: 'Latest workspace' }], 'run:RUN-2')); await Promise.resolve() })
    expect(hook.result.current.state.activeTabId).toBe('run:RUN-2')
  })
  it('does not echo an adopted server workspace back as another session write', async () => {
    getSession.mockResolvedValue(row([{ kind: 'run', runId: 'RUN-1', title: 'Current run' }]))
    const hook = mount(); await flush(); await advance()
    expect(hook.result.current.state.activeTabId).toBe(tab.id)
    expect(hook.onAdopt).toHaveBeenCalledTimes(1)
    expect(putSession).not.toHaveBeenCalled()
  })

  it.each([tab.id, `${tab.id}:fresh-slot`])('keeps workspace %s and its local history when only the remote timestamp/property order changed', async (id) => {
    seed(id); const hook = mount(true); await advance()
    const before = hook.result.current.state
    const doc = sessionFromYaml(sessionToYaml(before))
    const reordered = doc.tabs.map(t => Object.fromEntries(Object.entries(t).reverse()))
    getSession.mockResolvedValue(row(reordered, id))
    await act(async () => { window.dispatchEvent(new Event('focus')); await Promise.resolve() })
    expect(hook.result.current.state).toBe(before)
    expect(hook.onAdopt).not.toHaveBeenCalled()
    await advance()
    expect(putSession).toHaveBeenCalledTimes(1)
    getSession.mockResolvedValue(row(reordered, id, '2026-11-19T13:00:00Z'))
    await act(async () => { window.dispatchEvent(new Event('focus')); await Promise.resolve() })
    expect(hook.result.current.state).toBe(before)
  })

  it('ignores hidden events and shares a pending request across visibility/focus signals', async () => {
    seed(); const hook = mount(true); await advance()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')) })
    expect(getSession).not.toHaveBeenCalled()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    let finish!: (value: ReturnType<typeof row>) => void
    getSession.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    act(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')) })
    expect(getSession).toHaveBeenCalledTimes(1)
    await act(async () => { finish(row([{ kind: 'run', runId: 'RUN-2', title: 'Remote run' }], 'run:RUN-2')); await Promise.resolve() })
    expect(hook.result.current.state.activeTabId).toBe('run:RUN-2')
    expect(hook.onAdopt).toHaveBeenCalledTimes(1)
    await advance()
    expect(putSession).toHaveBeenCalledTimes(1)
  })

  it('does not let a delayed focus response overwrite a newer local action', async () => {
    seed(); const hook = mount(true); await advance()
    let finish!: (value: ReturnType<typeof row>) => void
    getSession.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    act(() => window.dispatchEvent(new Event('focus')))
    act(() => hook.result.current.openTab({ id: 'run:RUN-local', kind: 'run', runId: 'RUN-local', title: 'Local change' }))
    await act(async () => { finish(row([{ kind: 'run', runId: 'RUN-remote', title: 'Remote' }], 'run:RUN-remote')); await Promise.resolve() })
    expect(hook.result.current.state.activeTabId).toBe('run:RUN-local')
    expect(hook.onAdopt).not.toHaveBeenCalled()
    await advance()
    expect(putSession.mock.lastCall![0].activeTabId).toBe('run:RUN-local')
  })

  it('does not pull a competing session while local tabs are waiting to save', async () => {
    seed(); const hook = mount(true); await advance()
    getSession.mockResolvedValue(row([{ kind: 'run', runId: 'RUN-remote', title: 'Remote' }], 'run:RUN-remote'))
    act(() => hook.result.current.openTab({ id: 'run:RUN-local', kind: 'run', runId: 'RUN-local', title: 'Local change' }))
    await act(async () => { window.dispatchEvent(new Event('focus')); await Promise.resolve() })
    expect(getSession).not.toHaveBeenCalled()
    expect(hook.result.current.state.activeTabId).toBe('run:RUN-local')
  })
})
