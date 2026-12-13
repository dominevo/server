// @vitest-environment jsdom
/**
 * System → Diagnostics: ONE page with four tabs (Logs, Terminal, Capabilities,
 * API explorer) on `?tab=`. The pages it hosts keep their own parameters (`?node=`,
 * `?method=`, `?view=`), and the old addresses are not routes any more.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useSearchParams } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../Logs', () => ({ LogsPage: () => <p>logs-content</p> }))
vi.mock('../Capabilities', () => ({
  CapabilitiesPage: () => <p>capabilities-content</p>,
}))
vi.mock('../ApiExplorer', () => ({
  ApiExplorerPage: () => <p>api-explorer-content</p>,
}))
vi.mock('../Terminal', () => ({
  TerminalPage: () => {
    const [params] = useSearchParams()
    return <p>terminal-content node={params.get('node') ?? 'none'}</p>
  },
}))

import { DIAGNOSTICS_PAGE_PATH } from '../../../lib/system-page-url'
import { DiagnosticsPage } from '../Diagnostics'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={DIAGNOSTICS_PAGE_PATH} element={<DiagnosticsPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('DiagnosticsPage', () => {
  it('lives at /system/diagnostics and opens on Logs', () => {
    expect(DIAGNOSTICS_PAGE_PATH).toBe('/system/diagnostics')
    renderAt('/system/diagnostics')
    expect(screen.getByText('logs-content')).toBeTruthy()
  })

  it('renders the four tabs', () => {
    renderAt('/system/diagnostics')
    for (const label of ['Logs', 'Terminal', 'Capabilities', 'API explorer']) {
      expect(screen.getByRole('tab', { name: label })).toBeTruthy()
    }
  })

  it('a stale ?tab=jobs link falls back to Logs', () => {
    renderAt('/system/diagnostics?tab=jobs')
    expect(screen.getByText('logs-content')).toBeTruthy()
  })

  it('?tab=terminal&node=hub selects Terminal and keeps the node', () => {
    renderAt('/system/diagnostics?tab=terminal&node=hub')
    expect(screen.getByText('terminal-content node=hub')).toBeTruthy()
  })

  it.each([
    ['capabilities', 'capabilities-content'],
    ['api-explorer', 'api-explorer-content'],
  ])('?tab=%s deep-links to its tab', (tab, content) => {
    renderAt(`/system/diagnostics?tab=${tab}`)
    expect(screen.getByText(content)).toBeTruthy()
  })
})
