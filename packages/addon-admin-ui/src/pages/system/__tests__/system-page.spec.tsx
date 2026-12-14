// @vitest-environment jsdom
/**
 * System is Settings with the tabs General, Places and Areas; the pages it used to host are tabs
 * of Diagnostics, the old standalone routes no longer exist, and the sidebar lists System and Diagnostics once each.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../Places', () => ({ PlacesPage: () => <p>places-content</p> }))
vi.mock('../../Areas', () => ({ AreasPage: () => <p>areas-content</p> }))
vi.mock('../Settings', () => ({ SettingsPage: () => <p>settings-content</p> }))
vi.mock('../Diagnostics', () => ({ DiagnosticsPage: () => <p>diagnostics-content</p> }))

import { buildNavSections } from '../../../lib/nav-items'
import { DIAGNOSTICS_PAGE_PATH, SYSTEM_PAGE_PATH } from '../../../lib/system-page-url'
import { SystemPage } from '../System'

function Where() {
  const loc = useLocation()
  return <output data-testid="where">{loc.pathname + loc.search}</output>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={SYSTEM_PAGE_PATH} element={<SystemPage />} />
        <Route path="/system/storage" element={<div>data-page</div>} />
        <Route path={DIAGNOSTICS_PAGE_PATH} element={<div>diagnostics-page</div>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  )
}

describe('SystemPage', () => {
  it('opens on the General tab, beside Places and Areas', () => {
    renderAt('/system/settings')
    expect(screen.getByText('settings-content')).toBeTruthy()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'General',
      'Places',
      'Areas',
    ])
  })

  it.each([
    ['places', 'places-content'],
    ['areas', 'areas-content'],
  ])('?tab=%s shows that page', (tab, text) => {
    renderAt(`/system/settings?tab=${tab}`)
    expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByText('settings-content')).toBeNull()
  })

  it('the pages it used to host are not tabs of it any more', () => {
    renderAt('/system/settings?tab=capabilities')
    expect(screen.getByText('settings-content')).toBeTruthy()
    expect(screen.queryByText('capabilities-content')).toBeNull()
  })
})

describe('removed standalone routes', () => {
  it.each([
    '/system/capabilities',
    '/system/places',
    '/system/areas',
    '/system/api-explorer?method=addons.list',
  ])('%s matches no route and redirects nowhere', (from) => {
    renderAt(from)
    expect(screen.getByTestId('where').textContent).toBe(from)
    expect(screen.queryByText('diagnostics-page')).toBeNull()
  })
})

describe('sidebar', () => {
  const t = ((key: string, fallback?: string) => fallback ?? key) as never
  const paths = buildNavSections({ t, isAdmin: true }).flatMap((s) => s.items.map((i) => i.path))

  it('lists System and Diagnostics once, and none of the pages Diagnostics now hosts', () => {
    expect(paths.filter((p) => p === SYSTEM_PAGE_PATH)).toHaveLength(1)
    expect(paths.filter((p) => p === DIAGNOSTICS_PAGE_PATH)).toHaveLength(1)
    for (const gone of ['/system/capabilities', '/system/api-explorer'])
      expect(paths).not.toContain(gone)
    for (const gone of [
      '/system/logs',
      '/system/jobs',
      '/system/terminal',
      '/system/addon-settings',
      '/system/integrations',
    ]) {
      expect(paths).not.toContain(gone)
    }
  })
})
