// @vitest-environment jsdom
/**
 * Diagnostics with the REAL Logs and Terminal pages (only their leaf bodies are stubbed):
 * the inner `?view=` reaches its view next to `?tab=`, and the params a tab owns are dropped
 * when the operator leaves it.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  LogStream: () => <p>log-viewer</p>,
}))
vi.mock('../Jobs', () => ({ JobsPage: () => <p>jobs-content</p> }))
vi.mock('../Capabilities', () => ({ CapabilitiesPage: () => <p>capabilities-content</p> }))
vi.mock('../ApiExplorer', () => ({ ApiExplorerPage: () => <p>api-explorer-content</p> }))
vi.mock('../LogEvents', () => ({
  EVENTS_CATEGORIES_PARAM: 'categories',
  LogEventsTab: () => <p>log-events</p>,
}))
vi.mock('../Logging', () => ({
  LoggingPage: () => {
    const [params] = useSearchParams()
    return <p>log-destinations integration={params.get('integration') ?? 'none'}</p>
  },
}))
vi.mock('../LogLevels', () => ({ LogLevelsPage: () => <p>log-levels</p> }))
vi.mock('../LogDiagnostics', () => ({ LogDiagnosticsPage: () => <p>log-diagnostics</p> }))
vi.mock('../terminal/TerminalDevices', () => ({
  TerminalDevices: () => <p>terminal-devices</p>,
}))
vi.mock('../terminal/NodeShells', () => ({
  NODE_SHELL_PARAM: 'node',
  NodeShells: () => {
    const [params] = useSearchParams()
    return <p>node-shells node={params.get('node') ?? 'none'}</p>
  },
}))

import { DIAGNOSTICS_PAGE_PATH } from '../../../lib/system-page-url'
import { DiagnosticsPage } from '../Diagnostics'

function Where() {
  return <output data-testid="where">{useLocation().search}</output>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={DIAGNOSTICS_PAGE_PATH} element={<DiagnosticsPage />} />
      </Routes>
      <Where />
    </MemoryRouter>,
  )
}

describe('Diagnostics inner views', () => {
  it('?tab=logs&view=destinations reaches the Destinations view', () => {
    renderAt('/system/diagnostics?tab=logs&view=destinations&integration=file-logging')
    expect(screen.getByText('log-destinations integration=file-logging')).toBeTruthy()
  })

  it('?tab=logs opens the viewer', () => {
    renderAt('/system/diagnostics?tab=logs')
    expect(screen.getByText('log-viewer')).toBeTruthy()
  })

  it('?tab=terminal&view=shells&node=hub reaches the node shells with the node', () => {
    renderAt('/system/diagnostics?tab=terminal&view=shells&node=hub')
    expect(screen.getByText('node-shells node=hub')).toBeTruthy()
  })

  it('?tab=terminal opens Terminal devices', () => {
    renderAt('/system/diagnostics?tab=terminal')
    expect(screen.getByText('terminal-devices')).toBeTruthy()
  })

  it('leaving Logs drops its view and the params it owns', () => {
    renderAt('/system/diagnostics?tab=logs&view=destinations&integration=file-logging')
    const jobs = screen.getByRole('tab', { name: 'Jobs' })
    fireEvent.mouseDown(jobs)
    fireEvent.click(jobs)
    expect(screen.getByTestId('where').textContent).toBe('?tab=jobs')
  })
})
