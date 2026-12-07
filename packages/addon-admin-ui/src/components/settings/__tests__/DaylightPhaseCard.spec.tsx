import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const state = vi.hoisted(() => ({
  query: { data: undefined, isError: false } as { data: unknown; isError: boolean },
  setSettings: vi.fn(),
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useDaylightPhaseGetPhase: () => state.query,
    useDaylightPhaseSetSettings: () => ({ mutateAsync: state.setSettings, isPending: false }),
    DeviceValuePicker: () => <div data-testid="picker" />,
  }
})
vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})

vi.mock('../DaylightSwitchEstimate', () => ({
  DaylightSwitchEstimate: () => <div data-testid="estimate" />,
}))

import { DaylightPhaseCard } from '../DaylightPhaseCard'
import { PageSaveProvider } from '../page-save'

const SENSOR = {
  source: 'sensor',
  deviceId: 7,
  cap: 'ambient-light-sensor',
  fieldPath: 'illuminance',
  darkBelow: 20,
  hysteresis: 10,
  minDwellMin: 15,
} as const

function answer(data: unknown): void {
  state.query = { data, isError: false }
}

describe('DaylightPhaseCard', () => {
  it('a failed query says the phase could not be read, never day or night', () => {
    state.query = { data: undefined, isError: true }
    render(<DaylightPhaseCard />)
    expect(screen.getByText(/could not be read/i)).toBeTruthy()
    expect(screen.queryByText('Day')).toBeNull()
    expect(screen.queryByText('Night')).toBeNull()
  })

  it('a pending query shows loading', () => {
    state.query = { data: undefined, isError: false }
    render(<DaylightPhaseCard />)
    expect(screen.getByText(/Reading the current phase/i)).toBeTruthy()
  })

  it('a null phase is Unknown, with the no-location line only for the sun source', () => {
    answer({ phase: null, configured: { source: 'sun' }, fallbackReason: null, checkedAt: 1 })
    const { unmount } = render(<DaylightPhaseCard />)
    expect(screen.getByText('Unknown')).toBeTruthy()
    expect(screen.getByText(/site has no location/i)).toBeTruthy()
    expect(screen.queryByText('Day')).toBeNull()
    unmount()
    answer({ phase: null, configured: SENSOR, fallbackReason: null, checkedAt: 1 })
    render(<DaylightPhaseCard />)
    expect(screen.queryByText(/site has no location/i)).toBeNull()
  })

  it('a sensor with a sun fallback shows the sun verdict and the reason', () => {
    answer({
      phase: { phase: 'night', since: 1, source: 'sun' },
      configured: SENSOR,
      fallbackReason: 'Porch sensor did not answer.',
      checkedAt: 1,
    })
    render(<DaylightPhaseCard />)
    expect(screen.getByText('Night')).toBeTruthy()
    expect(screen.getByText(/Decided by the sun/i)).toBeTruthy()
    expect(screen.getByTestId('daylight-fallback').textContent).toContain(
      'Porch sensor did not answer.',
    )
  })

  it('a refetch with the same values keeps an edit in progress', () => {
    const make = () => ({
      phase: { phase: 'day', since: 1, source: 'sensor' },
      configured: { ...SENSOR },
      fallbackReason: null,
      checkedAt: 1,
    })
    answer(make())
    const { rerender } = render(<DaylightPhaseCard />)
    const night = () => screen.getByLabelText('Night below') as HTMLInputElement
    const saveBar = () => screen.queryByRole('button', { name: /^save$/i })
    expect(saveBar()).toBeNull()
    fireEvent.change(night(), { target: { value: '55' } })
    expect(saveBar()).not.toBeNull()
    answer(make())
    rerender(<DaylightPhaseCard />)
    expect(saveBar()).not.toBeNull()
  })

  it('inside a page it draws no bar of its own: the page bar saves its draft', async () => {
    state.setSettings.mockReset()
    state.setSettings.mockResolvedValue(undefined)
    answer({
      phase: { phase: 'day', since: 1, source: 'sensor' },
      configured: { ...SENSOR },
      fallbackReason: null,
      checkedAt: 1,
    })
    render(
      <PageSaveProvider>
        <DaylightPhaseCard />
      </PageSaveProvider>,
    )
    fireEvent.change(screen.getByLabelText('Night below'), { target: { value: '55' } })
    const saves = screen.getAllByRole('button', { name: /^save$/i })
    expect(saves).toHaveLength(1)
    fireEvent.click(saves[0] as HTMLElement)
    await waitFor(() => expect(state.setSettings).toHaveBeenCalledTimes(1))
    expect(state.setSettings.mock.calls[0]?.[0]).toMatchObject({ source: 'sensor', darkBelow: 55 })
  })
})
