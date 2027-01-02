// @vitest-environment jsdom
/** What needs a hand as a tile: what each size draws, the whole list behind the title, and marking as replaced. */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { forgetSent, markSent, REPLACE_CONFIRM_MS } from '../../dashboards/data/sent-rows'
import { button, dialog, open, press } from './command-screen'
import { change, host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, servePage } from './page-hub'

beforeEach(() => {
  resetHost()
  forgetSent()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const battery = (deviceId: number, name: string, value: number) => ({
  deviceId,
  name,
  place: null,
  item: null,
  word: 'low',
  level: { value, unit: '%' },
  since: null,
})
const filter = (resettable?: boolean) => ({
  deviceId: 9,
  name: 'Vacuum',
  place: 'Hall',
  item: { key: 'filter', name: 'Air filter', ...(resettable !== undefined && { resettable }) },
  word: 'low',
  level: { value: 3, unit: '%' },
  since: null,
})
const family = (rows: readonly unknown[], unread = 0) => ({
  state: 'read',
  threshold: 20,
  total: rows.length,
  unread,
  rows,
})
const SEVEN = [4, 9, 12, 14, 17, 18, 19].map((value, i) => battery(i + 1, `Sensor ${i + 1}`, value))

function show(families: object, config: Record<string, unknown>, cells: Cells): void {
  host.answers.set('deviceTiles.getDeviceAttention', () => ({
    checkedAt: 1,
    freshUntil: 2,
    families,
  }))
  servePage([], [widget('attention1', 'attention', [], config)], cells)
  open()
}
const NONE = { batteries: null, consumables: null, offline: null }

describe('the tile of what needs a hand', () => {
  it('draws the rows that fit under the title and never scrolls: the rest is behind the title', async () => {
    show({ ...NONE, batteries: family(SEVEN) }, { show: 'batteries' }, { w: 2, h: 2 })

    expect(await button('Sensor 1')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Sensor 5/ })).not.toBeNull()
    expect(screen.queryByRole('button', { name: /^Sensor 6/ })).toBeNull()

    await press('Batteries, 7')
    const list = dialog()
    expect(list).not.toBeNull()
    expect(within(list as HTMLElement).getByRole('button', { name: /^Sensor 7, 19%/ })).toBeTruthy()
  })

  it('opens the device of the row that was pressed', async () => {
    show({ ...NONE, batteries: family(SEVEN) }, { show: 'batteries' }, { w: 2, h: 2 })

    await press('Sensor 2')
    expect(host.opened).toEqual([2])
  })

  it('asks the hub at the threshold the tile was given, for its family alone', async () => {
    const asked: unknown[] = []
    host.answers.set('deviceTiles.getDeviceAttention', (input) => {
      asked.push(input)
      return { checkedAt: 1, freshUntil: 2, families: { ...NONE, batteries: family([]) } }
    })
    servePage(
      [],
      [widget('attention1', 'attention', [], { show: 'batteries', batteryPercent: 35 })],
    )
    open()

    await waitFor(() => expect(asked.length).toBeGreaterThan(0))
    expect(asked[0]).toMatchObject({ families: ['batteries'], batteryPercent: 35 })
  })

  it('says a read that failed was not read: a dash, never a zero and never "all fine"', async () => {
    host.answers.set('deviceTiles.getDeviceAttention', () => {
      throw new Error('no answer')
    })
    servePage([], [widget('attention1', 'attention', [], { show: 'batteries' })], { w: 2, h: 2 })
    open()

    expect(await button('Batteries, –')).toBeTruthy()
    expect(await screen.findByText('Not read', undefined, { timeout: 3_000 })).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
    expect(screen.queryByText('All fine')).toBeNull()
  })

  it.each([
    ['en-GB', /^Not read since \d\d:\d\d$/],
    ['en-US', /^Not read since \d\d:\d\d (AM|PM)$/],
  ])('says since when it was not read, in the clock of the person (%s)', async (locale, words) => {
    let away = false
    host.dateLocale = locale
    host.answers.set('deviceTiles.getDeviceAttention', () => {
      if (away) throw new Error('no answer')
      return { checkedAt: 1, freshUntil: 2, families: { ...NONE, batteries: family(SEVEN) } }
    })
    servePage([], [widget('attention1', 'attention', [], { show: 'batteries' })], { w: 2, h: 2 })
    open()
    expect(await button('Batteries, 7')).toBeTruthy()

    // The hub stops answering, and the app is looked at again.
    away = true
    act(() => change({ frameActive: false }))
    act(() => change({ frameActive: true }))

    expect(await screen.findByText(words, undefined, { timeout: 3_000 })).toBeTruthy()
    expect(await button('Batteries, –')).toBeTruthy()
    expect(screen.queryByText('Sensor 1')).toBeNull()
  })

  it('draws nothing to press and does not fall on a hub without the read', async () => {
    servePage([], [widget('attention1', 'attention', [], { show: 'consumables' })], { w: 4, h: 2 })
    open()

    expect(await button('Consumables, –')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /as replaced/ })).toBeNull()
  })

  it('says three counts on a wide low tile of everything', async () => {
    show(
      { batteries: family(SEVEN), consumables: family([filter()]), offline: family([]) },
      { show: 'all' },
      { w: 4, h: 1 },
    )

    const counts = await button('7 batteries')
    expect(counts.getAttribute('aria-label')).toContain('1 consum., 0 offline')
  })

  it('never cuts a value: a long name gives way to it, at every size with rows', async () => {
    const long = battery(1, 'The sensor of the window over the stairs to the cellar', 4)
    for (const cells of [
      { w: 2, h: 2 },
      { w: 4, h: 2 },
    ]) {
      show({ ...NONE, batteries: family([long]) }, { show: 'batteries' }, cells)
      const value = await screen.findByTestId('attention-value')
      expect(value.textContent).toBe('4%')
      expect(JSON.parse(value.getAttribute('data-style') ?? '{}')).toMatchObject({ flexShrink: 0 })
      cleanup()
    }
  })

  it('keeps the values in one column beside a check: a row without it holds its room', async () => {
    host.admin = true
    const toner = { ...filter(false), deviceId: 42, item: { key: 'toner', name: 'Black toner' } }
    show(
      { ...NONE, consumables: family([filter(true), toner]) },
      { show: 'consumables' },
      { w: 4, h: 2 },
    )
    expect(await button('Mark Air filter as replaced')).toBeTruthy()
    expect(screen.getAllByTestId('attention-check-room')).toHaveLength(1)
    cleanup()
    // Nothing to mark anywhere: no room is held, the values reach the edge.
    show({ ...NONE, consumables: family([toner]) }, { show: 'consumables' }, { w: 4, h: 2 })
    expect(await button('Black toner')).toBeTruthy()
    expect(screen.queryByTestId('attention-check-room')).toBeNull()
  })

  describe('marking a consumable as replaced', () => {
    const wide = (resettable?: boolean): void =>
      show(
        { ...NONE, consumables: family([filter(resettable)]) },
        { show: 'consumables' },
        { w: 4, h: 2 },
      )

    it('is offered only where the hub says the item can be reset', async () => {
      wide()
      expect(await button('Air filter')).toBeTruthy()
      expect(screen.queryByRole('button', { name: /as replaced/ })).toBeNull()
    })

    it('is not offered in a tight tile, and is in its list', async () => {
      show(
        { ...NONE, consumables: family([filter(true)]) },
        { show: 'consumables' },
        { w: 2, h: 2 },
      )
      expect(await button('Air filter')).toBeTruthy()
      expect(screen.queryByRole('button', { name: /as replaced/ })).toBeNull()

      await press('Consumables, 1')
      expect(
        within(dialog() as HTMLElement).getByRole('button', {
          name: 'Mark Air filter as replaced',
        }),
      ).toBeTruthy()
    })

    it('asks first, and sends nothing on a no', async () => {
      host.confirmAnswer = false
      wide(true)
      await press('Mark Air filter as replaced')

      await waitFor(() => expect(host.confirms).toEqual(['Mark Air filter as replaced?']))
      expect(host.attempts).toEqual([])
    })

    it('says "sent" after the yes of the hub, until the device reports the new level', async () => {
      host.confirmAnswer = true
      host.commands.set('consumables.reset', () => undefined)
      wide(true)
      await press('Mark Air filter as replaced')

      expect(await button('Air filter, sent')).toBeTruthy()
      expect(host.sent.map((one) => one.input)).toEqual([{ deviceId: 9, key: 'filter' }])
      expect(screen.queryByRole('button', { name: /as replaced/ })).toBeNull()
    })

    it('cannot be sent twice while the hub has not answered yet', async () => {
      host.confirmAnswer = true
      host.commands.set('consumables.reset', () => new Promise(() => undefined))
      wide(true)
      await press('Mark Air filter as replaced')

      expect(await button('Air filter, sent')).toBeTruthy()
      expect(screen.queryByRole('button', { name: /as replaced/ })).toBeNull()
    })

    it('is not marked by the same device number of another hub', async () => {
      markSent('https://other.test/', 'consumables:9:filter', Date.now())
      wide(true)

      expect(await button('Mark Air filter as replaced')).toBeTruthy()
      expect(screen.queryByText('sent')).toBeNull()
    })

    it('goes back to its value when the device did not report in time, says so, and asks again', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      host.confirmAnswer = true
      host.commands.set('consumables.reset', () => undefined)
      wide(true)
      await press('Mark Air filter as replaced')
      expect(await button('Air filter, sent')).toBeTruthy()

      await act(() => vi.advanceTimersByTimeAsync(REPLACE_CONFIRM_MS - 1_000))
      expect(screen.queryByText('sent')).not.toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(1_000))

      expect(await screen.findByText('Air filter, Vacuum: replacement not confirmed')).toBeTruthy()
      expect(screen.queryByText('sent')).toBeNull()
      expect(screen.queryByText('3%')).not.toBeNull()

      await press('Mark Air filter as replaced')
      await waitFor(() => expect(host.confirms).toHaveLength(2))
      expect(host.confirms[1]).toBe('Mark Air filter as replaced?')
      expect(await button('Air filter, sent')).toBeTruthy()
      expect(host.sent).toHaveLength(2)
      expect(screen.queryByText(/not confirmed/)).toBeNull()
    })

    it('says a failure in words and keeps the row as it was', async () => {
      host.confirmAnswer = true
      wide(true)
      await press('Mark Air filter as replaced')

      expect(await screen.findByText(/was not marked as replaced/)).toBeTruthy()
      expect(screen.queryByText('sent')).toBeNull()
      fireEvent.click(await button('Close'))
      expect(await button('Mark Air filter as replaced')).toBeTruthy()
    })
  })
})
