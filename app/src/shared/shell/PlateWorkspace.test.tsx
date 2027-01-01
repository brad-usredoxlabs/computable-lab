import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProtocolSelectionProvider, useProtocolSelection } from '../../event-editor/protocol/ProtocolSelectionContext'
import { PlateWorkspace } from './PlateWorkspace'

// Vitest selects the package's server build, which skips panel registration.
// Exercise the browser implementation including its layout constraints.
vi.mock('react-resizable-panels', () => vi.importActual('../../../node_modules/react-resizable-panels/dist/react-resizable-panels.browser.js'))

afterEach(() => { cleanup(); sessionStorage.clear() })
const steps = [
  {stepId: 'first', label: 'First', ordinal: 1},
  {stepId: 'second', label: 'Second', ordinal: 2},
]

function Editor() {
  const selection = useProtocolSelection()!
  return <>
    <button onClick={() => {
      selection.setProtocol({recordId: 'PRT-one'})
      selection.setSteps(steps)
    }}>Attach</button>
    <output>{selection.focusedStep?.label}</output>
  </>
}

function Nav() {
  const selection = useProtocolSelection()!
  return <button onClick={() => selection.setFocusedStep(steps[1]!)}>Inspect</button>
}

function workspace(id: string, mobile = false) {
  return <ProtocolSelectionProvider key={id}>
    <PlateWorkspace workspaceId={id} mobile={mobile} viewerToolbar={null}
      navPane={<Nav />} leftPane={<Editor />} rightPane={<textarea aria-label="Message" />} />
  </ProtocolSelectionProvider>
}
const button = (name: string) => screen.getByRole('button', {name})
const click = (name: string) => fireEvent.click(button(name))

it('reveals an attachment once and retains both step focus and chat on collapse', () => {
  const view = render(workspace('one'))
  const composer = screen.getByLabelText('Message')
  fireEvent.change(composer, { target: {value:'unsent'} })
  expect(button('Show protocol pane')).toBeDefined()
  click('Attach')
  click('Inspect')
  click('Hide protocol pane')
  click('Hide chat')
  expect(view.container.querySelector('.cl-workspace__pane--action')?.getAttribute('data-panel-size')).toBe('100.0')
  expect(screen.getByRole('status').textContent).toBe('Second')
  click('Step 2 of 2 · Second')
  click('Ask AI')
  expect(screen.getByLabelText('Message')).toBe(composer)
  expect(composer).toHaveProperty('value','unsent')
  click('Hide protocol pane')
  view.unmount()
  render(workspace('one'))
  click('Attach')
  expect(button('Show protocol pane')).toBeDefined()
})

it('restores separate pane choices for each tab', () => {
  const view = render(workspace('one'))
  click('Show protocol pane')
  click('Hide chat')
  view.rerender(workspace('two'))
  expect(button('Show protocol pane')).toBeDefined()
  expect(button('Hide chat')).toBeDefined()
  view.rerender(workspace('one'))
  expect(button('Hide protocol pane')).toBeDefined()
  expect(button('Ask AI')).toBeDefined()
})

it('keeps the plate mounted while using either pane on narrow screens', () => {
  render(workspace('one', true))
  const editor = button('Attach')
  click('Show protocol pane')
  click('Inspect')
  click('Ask AI')
  click('Hide chat')
  expect(button('Attach')).toBe(editor)
  expect(screen.getByRole('status').textContent).toBe('Second')
})
