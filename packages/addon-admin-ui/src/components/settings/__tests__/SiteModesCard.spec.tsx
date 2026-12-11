import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({
  query: { data: undefined, isError: false } as {
    data: unknown
    isError: boolean
  },
  setSettings: vi.fn(),
  setOverride: vi.fn(),
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useSiteModesGetModes: () => state.query,
    useSiteModesSetSettings: () => ({
      mutateAsync: state.setSettings,
      isPending: false,
    }),
    useSiteModesSetOverride: () => ({
      mutateAsync: state.setOverride,
      isPending: false,
    }),
  }
})
vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})

import { SiteModesCard } from '../SiteModesCard'

const CONFIGURED = {
  season: { source: 'schedule', summerStarts: '04-01', winterStarts: '10-01' },
  holiday: {
    source: 'schedule',
    ranges: [{ from: '2026-08-01', to: '2026-08-10' }],
  },
} as const

function answer(configured: unknown = CONFIGURED): void {
  state.query = {
    data: {
      modes: { season: 'winter', holiday: false, nextChangeAtMs: null },
      sources: { season: 'override', holiday: 'schedule' },
      configured,
      checkedAt: 1,
    },
    isError: false,
  }
}

describe('SiteModesCard', () => {
  it('a failed query says it could not be read, never a season', () => {
    state.query = { data: undefined, isError: true }
    render(<SiteModesCard />)
    expect(screen.getByText(/could not be read/i)).toBeTruthy()
    expect(screen.queryByText('Summer')).toBeNull()
    expect(screen.queryByText('Winter')).toBeNull()
  })

  it('a pending query shows loading', () => {
    state.query = { data: undefined, isError: false }
    render(<SiteModesCard />)
    expect(screen.getByText(/Reading the current season/i)).toBeTruthy()
  })

  it('shows the value in force and what decided it', () => {
    answer()
    render(<SiteModesCard />)
    expect(screen.getByText('Winter')).toBeTruthy()
    expect(screen.getByText(/Held by hand/)).toBeTruthy()
    expect(screen.getByText('Not a holiday')).toBeTruthy()
  })

  it('holding a value is a one-shot call; nothing saves from a field change', () => {
    answer()
    state.setOverride.mockResolvedValue(undefined)
    render(<SiteModesCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Hold summer' }))
    expect(state.setOverride).toHaveBeenCalledWith({
      mode: 'season',
      value: 'summer',
    })
    expect(state.setSettings).not.toHaveBeenCalled()
  })

  it('an edited date waits for Save, then writes the whole settings', () => {
    answer()
    state.setSettings.mockResolvedValue(undefined)
    render(<SiteModesCard />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Summer starts (month)' }))
    fireEvent.click(screen.getByRole('option', { name: 'May' }))
    expect(state.setSettings).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(state.setSettings).toHaveBeenCalledWith({
      ...CONFIGURED,
      season: { ...CONFIGURED.season, summerStarts: '05-01' },
    })
  })
})
