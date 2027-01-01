/**
 * Tests for GlobalNavbar — verifies the primary destinations
 * and the global search bar are rendered.
 */

import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { GlobalNavbar } from './GlobalNavbar'
import { ThemeProvider } from './useTheme'

afterEach(() => {
  cleanup()
})

/** Force the mobile viewport branch by mocking window.matchMedia to match. */
function installMobileViewport() {
  const original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  return () => {
    window.matchMedia = original
  }
}

describe('GlobalNavbar', () => {
  it('renders all primary destinations', () => {
    render(
      <MemoryRouter>
        <GlobalNavbar />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('global-nav-dashboard').textContent).toBe('Dashboard')
    expect(screen.getByTestId('global-nav-projects')).toBeDefined()
    expect(screen.getByTestId('global-nav-analysis')).toBeDefined()
    expect(screen.getByTestId('global-nav-library')).toBeDefined()
    expect(screen.getByTestId('global-nav-gather')).toBeDefined()
  })

  it('opens the dashboard from a run and preserves Projects as the active run destination', () => {
    render(
      <MemoryRouter initialEntries={['/runs/test']}>
        <GlobalNavbar />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('global-nav-projects').classList.contains('global-navbar__dest--active')).toBe(true)
    fireEvent.click(screen.getByTestId('global-nav-dashboard'))
    expect(screen.getByTestId('global-nav-dashboard').classList.contains('global-navbar__dest--active')).toBe(true)
  })

  it('renders global search bar', () => {
    render(
      <MemoryRouter>
        <GlobalNavbar />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('global-search-bar')).toBeDefined()
  })

  it('renders create menu', () => {
    render(
      <MemoryRouter>
        <GlobalNavbar />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('create-menu')).toBeDefined()
  })

  it('collapses destinations into the hamburger slide-down on mobile', () => {
    const restore = installMobileViewport()
    render(
      <MemoryRouter>
        <GlobalNavbar />
      </MemoryRouter>,
    )

    // Only brand + hamburger are visible; dests are tucked away.
    const hamburger = screen.getByLabelText('Open menu')
    expect(hamburger).toBeDefined()
    expect(screen.queryByTestId('global-nav-gather')).toBeNull()

    // Opening the menu reveals all destinations plus search/create.
    fireEvent.click(hamburger)
    expect(screen.getByTestId('global-nav-dashboard').textContent).toBe('Dashboard')
    expect(screen.getByTestId('global-nav-projects')).toBeDefined()
    expect(screen.getByTestId('global-nav-analysis')).toBeDefined()
    expect(screen.getByTestId('global-nav-library')).toBeDefined()
    expect(screen.getByTestId('global-nav-gather')).toBeDefined()
    expect(screen.getByTestId('global-search-bar')).toBeDefined()
    expect(screen.getByTestId('create-menu')).toBeDefined()

    restore()
  })

  /**
   * The mobile hamburger hosts the footer controls (Create, User, Settings).
   * Those controls open their OWN overlay, rendered INSIDE the menu subtree, so
   * the menu must stay mounted while one of them is used. The menu's blanket
   * `closest('a, button')` auto-close used to unmount the settings dropdown on
   * the same click that opened it — Settings/Theme/About were unreachable on a
   * phone.
   */
  it('keeps the mobile menu mounted when the Settings gear opens its dropdown', () => {
    const restore = installMobileViewport()
    render(
      <ThemeProvider>
        <MemoryRouter>
          <GlobalNavbar />
        </MemoryRouter>
      </ThemeProvider>,
    )

    fireEvent.click(screen.getByLabelText('Open menu'))
    fireEvent.click(screen.getByTestId('settings-menu-trigger'))

    // The menu (and therefore the settings dropdown inside it) is still there.
    expect(screen.getByTestId('global-nav-projects')).toBeDefined()
    expect(screen.getByTestId('brand-menu-dropdown')).toBeDefined()

    restore()
  })

  it('dismisses the mobile menu when a workspace control opens content in the main pane', () => {
    const restore = installMobileViewport()
    render(<MemoryRouter><GlobalNavbar controls={<button data-menu-dismiss="true">Role bindings</button>} /></MemoryRouter>)
    fireEvent.click(screen.getByLabelText('Open menu'))
    fireEvent.click(screen.getByRole('button', { name: 'Role bindings' }))
    expect(screen.queryByRole('button', { name: 'Role bindings' })).toBeNull()
    expect(screen.getByLabelText('Open menu')).toBeDefined()
    restore()
  })

  it('still closes the mobile menu when a destination navigates', () => {
    const restore = installMobileViewport()
    render(
      <MemoryRouter>
        <GlobalNavbar />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByLabelText('Open menu'))
    fireEvent.click(screen.getByTestId('global-nav-library'))

    expect(screen.queryByTestId('global-nav-projects')).toBeNull()

    restore()
  })
})
