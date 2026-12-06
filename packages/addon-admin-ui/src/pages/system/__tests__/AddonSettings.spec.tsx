/**
 * System -> Addon settings: the selection lives in the URL, the form is `AddonClusterSettings`
 * with `showAll`, and the picker only exists when there is something to pick.
 * Only the tRPC hooks and the form body are stubbed; the page, its table and select are real.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface IndexState {
  isLoading: boolean
  isError: boolean
  data: { entries: readonly { addonId: string; scope: string }[] } | undefined
}

const refetch = vi.fn()
let indexState: IndexState
const formProps = vi.fn()

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useAddonSettingsListSettingsIndex: () => ({ ...indexState, refetch }),
    useAddonsList: () => ({
      data: [
        { manifest: { id: 'alpha', name: 'Alpha' } },
        { manifest: { id: 'beta', name: 'Beta' } },
      ],
    }),
  }
})

vi.mock('../../../components/addons/AddonClusterSettings', () => ({
  AddonClusterSettings: (props: { addonId: string; showAll?: boolean }) => {
    formProps(props)
    return <div data-testid="form">{props.addonId}</div>
  },
}))

import { AddonSettingsPage } from '../AddonSettings'

function Probe() {
  const loc = useLocation()
  return <div data-testid="loc">{loc.pathname + loc.search}</div>
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AddonSettingsPage />
      <Probe />
    </MemoryRouter>,
  )
}

const TWO: IndexState = {
  isLoading: false,
  isError: false,
  data: {
    entries: [
      { addonId: 'alpha', scope: 'cluster' },
      { addonId: 'beta', scope: 'cluster' },
    ],
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  indexState = TWO
})
afterEach(cleanup)

describe('selection', () => {
  it('falls back to the first addon when none is requested', () => {
    renderAt('/system/addons?tab=settings')
    expect(screen.getByTestId('form').textContent).toBe('alpha')
    expect(formProps).toHaveBeenLastCalledWith(expect.objectContaining({ showAll: true }))
  })

  it('falls back to the first addon when the requested id is unknown', () => {
    renderAt('/system/addons?tab=settings&addon=nope')
    expect(screen.getByTestId('form').textContent).toBe('alpha')
  })

  it('opens the addon named by ?addon=', () => {
    renderAt('/system/addons?tab=settings&addon=beta')
    expect(screen.getByTestId('form').textContent).toBe('beta')
  })

  it('clicking row 2 shows that addon with showAll and writes it to the URL', () => {
    renderAt('/system/addons?tab=settings')
    fireEvent.click(screen.getByText('Beta'))
    expect(screen.getByTestId('form').textContent).toBe('beta')
    expect(formProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ addonId: 'beta', showAll: true }),
    )
    expect(screen.getByTestId('loc').textContent).toBe('/system/addons?tab=settings&addon=beta')
  })

  it('keeps section and field from a deep link, drops them on switching addon', () => {
    renderAt('/system/addons?tab=settings&addon=alpha&section=s1&field=f1')
    expect(screen.getByTestId('loc').textContent).toBe(
      '/system/addons?tab=settings&addon=alpha&section=s1&field=f1',
    )
    fireEvent.click(screen.getByText('Beta'))
    expect(screen.getByTestId('loc').textContent).toBe('/system/addons?tab=settings&addon=beta')
  })
})

describe('the picker gate', () => {
  it('shows a picker with 2 addons', () => {
    renderAt('/system/addons?tab=settings')
    expect(screen.getByText('Beta')).toBeTruthy()
    expect(screen.getByRole('combobox')).toBeTruthy()
  })

  it('shows no picker with 1 addon', () => {
    indexState = { ...TWO, data: { entries: [{ addonId: 'alpha', scope: 'cluster' }] } }
    renderAt('/system/addons?tab=settings')
    expect(screen.getByTestId('form').textContent).toBe('alpha')
    expect(screen.queryByText('Beta')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})

describe('states', () => {
  it('renders no form while loading', () => {
    indexState = { isLoading: true, isError: false, data: undefined }
    renderAt('/system/addons?tab=settings')
    expect(screen.queryByTestId('form')).toBeNull()
  })

  it('renders an error with retry', () => {
    indexState = { isLoading: false, isError: true, data: undefined }
    renderAt('/system/addons?tab=settings')
    expect(screen.queryByTestId('form')).toBeNull()
    fireEvent.click(screen.getByRole('button'))
    expect(refetch).toHaveBeenCalled()
  })

  it('renders the empty state when no addon has a cluster setting', () => {
    indexState = { ...TWO, data: { entries: [{ addonId: 'alpha', scope: 'node' }] } }
    renderAt('/system/addons?tab=settings')
    expect(screen.queryByTestId('form')).toBeNull()
    expect(screen.getByText('No addon has cluster-wide settings')).toBeTruthy()
  })
})
