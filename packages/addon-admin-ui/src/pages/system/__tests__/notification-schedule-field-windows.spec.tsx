/**
 * The notification schedule's window rows are edited through `TimeWindowInput`;
 * the stored `NcSchedule` keeps its shape (`days` 0-6, `startMinute`,
 * `endMinute`, `timezone`, `invert`).
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { NcSchedule } from '@dominevo/types'
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return { ...actual, useSystemGetSiteLocation: () => ({ data: undefined }) }
})

import { ScheduleField } from '../notification-schedule-field'

const SCHEDULE: NcSchedule = {
  windows: [{ days: [5, 6], startMinute: 1320, endMinute: 360 }],
  timezone: 'Europe/Rome',
  invert: true,
}

describe('ScheduleField windows', () => {
  it('shows an overnight stored window as two clock times and says it crosses midnight', () => {
    render(<ScheduleField value={SCHEDULE} onChange={() => {}} />)
    expect(screen.getByDisplayValue('22:00')).toBe(screen.getByLabelText('From: Time'))
    expect(screen.getByDisplayValue('06:00')).toBe(screen.getByLabelText('To: Time'))
    expect(screen.getByTestId('schedule-window-wraps')).toBeTruthy()
    expect(screen.queryByText('At a sun event')).toBeNull()
  })

  it('an edited time is stored in minutes and the timezone and invert flag survive', () => {
    const onChange = vi.fn()
    render(<ScheduleField value={SCHEDULE} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('To: Time'), {
      target: { value: '07:30' },
    })
    expect(onChange).toHaveBeenCalledWith({
      ...SCHEDULE,
      windows: [{ days: [5, 6], startMinute: 1320, endMinute: 450 }],
    })
  })

  it('a stored sun range survives an edit made in a field that does not offer sun times', () => {
    const between = {
      from: { kind: 'sun' as const, event: 'sunset' as const, offsetMin: 0 },
      to: { kind: 'sun' as const, event: 'sunrise' as const, offsetMin: 30 },
    }
    const onChange = vi.fn()
    const sun: NcSchedule = {
      ...SCHEDULE,
      windows: [{ days: [5, 6], startMinute: 1200, endMinute: 390, between }],
    }
    render(<ScheduleField value={sun} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sat' }))
    expect(onChange).toHaveBeenCalledWith({
      ...sun,
      windows: [{ days: [5], startMinute: 1200, endMinute: 390, between }],
    })
  })

  it('a pressed day is stored as its number, and the last day cannot be released', () => {
    const onChange = vi.fn()
    render(<ScheduleField value={SCHEDULE} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sat' }))
    expect(onChange).toHaveBeenCalledWith({
      ...SCHEDULE,
      windows: [{ days: [5], startMinute: 1320, endMinute: 360 }],
    })
    onChange.mockClear()
    const lastDay: NcSchedule = {
      ...SCHEDULE,
      windows: [{ days: [5], startMinute: 1320, endMinute: 360 }],
    }
    render(<ScheduleField value={lastDay} onChange={onChange} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Fri' })[1] as HTMLElement)
    expect(onChange).not.toHaveBeenCalled()
  })

  describe('season and holiday clause', () => {
    function pick(name: string, option: string): void {
      fireEvent.click(screen.getByRole('combobox', { name }))
      fireEvent.click(screen.getByRole('option', { name: option }))
    }

    it('is offered only where the consumer reads the site, and not on a clock-only field', () => {
      render(<ScheduleField value={SCHEDULE} onChange={() => {}} />)
      expect(screen.queryByRole('combobox', { name: 'Season' })).toBeNull()
    })

    it('sets the clause beside the windows; the windows, timezone and invert survive', () => {
      const onChange = vi.fn()
      render(<ScheduleField value={SCHEDULE} onChange={onChange} allowSunTimes />)
      pick('Season', 'Winter')
      expect(onChange).toHaveBeenCalledWith({
        ...SCHEDULE,
        modes: { season: 'winter' },
      })
    })

    it('a clause-only schedule has no invert toggle; one with a time window keeps it', () => {
      const clauseOnly: NcSchedule = {
        windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1440 }],
        modes: { holiday: true },
      }
      const { unmount } = render(
        <ScheduleField value={clauseOnly} onChange={() => {}} allowSunTimes />,
      )
      expect(screen.queryByLabelText('Active outside the windows')).toBeNull()
      unmount()
      render(
        <ScheduleField
          value={{ ...SCHEDULE, invert: false, modes: { holiday: true } }}
          onChange={() => {}}
          allowSunTimes
        />,
      )
      expect(screen.getByLabelText('Active outside the windows')).toBeTruthy()
    })

    it('editing a window keeps the stored clause', () => {
      const onChange = vi.fn()
      const withModes: NcSchedule = { ...SCHEDULE, modes: { holiday: false } }
      render(<ScheduleField value={withModes} onChange={onChange} allowSunTimes />)
      fireEvent.change(screen.getByLabelText('To: Time'), {
        target: { value: '07:30' },
      })
      expect(onChange).toHaveBeenCalledWith({
        ...withModes,
        windows: [{ days: [5, 6], startMinute: 1320, endMinute: 450 }],
      })
    })

    it('a clause with no window is stored over an all-day window', () => {
      const onChange = vi.fn()
      render(<ScheduleField value={undefined} onChange={onChange} allowSunTimes />)
      pick('Holiday', 'Holiday')
      expect(onChange).toHaveBeenCalledWith({
        windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1440 }],
        modes: { holiday: true },
      })
    })

    it('Any on the only chosen key removes the clause from the stored schedule', () => {
      const onChange = vi.fn()
      render(
        <ScheduleField
          value={{ ...SCHEDULE, modes: { season: 'summer' } }}
          onChange={onChange}
          allowSunTimes
        />,
      )
      pick('Season', 'Any')
      expect(onChange).toHaveBeenCalledWith(SCHEDULE)
    })
  })
})
