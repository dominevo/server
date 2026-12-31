/** What a review of the phone's page found (planning#1696). */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  alarmHome,
  alarmOff,
  alarmVacation,
  dimmerOn,
} from '../../dashboards/__fixtures__/controls'
import { widget } from '../../dashboards/__fixtures__/documents'
import { forecastAt } from '../../dashboards/__fixtures__/readings'
import { lampOn, text, tile } from '../../dashboards/__fixtures__/tiles'
import { RoomTile, type RoomTileData } from '../tiles/RoomTile'
import { open } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { type Cells, deviceWidget, servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const styled = (id: number): DashboardWidget => ({
  ...deviceWidget(id),
  look: { style: 'control' },
})
const found = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByText(words, undefined, { timeout: 3_000 })
const button = (name: RegExp): HTMLElement | null => screen.queryByRole('button', { name })
const boxOf = (element: HTMLElement): { height?: number; minHeight?: number } =>
  JSON.parse(element.getAttribute('data-box') ?? '{}')
// A calendar's own colour, as the hub sends it.
const HUE = '#3366aa' // ui-check-ok: as above
const broken = (): never => {
  throw new Error('broken')
}

function show(one: DeviceTile, cells: Cells): void {
  servePage([one], [styled(one.authority)], cells)
  open()
}

/** As the hub sends it: an armed panel offers to disarm and nothing else. */
const panel = (state: DeviceTile['state'], words: string): DeviceTile => ({
  ...alarmHome(1),
  state,
  tone: state === 'triggered' ? 'danger' : 'warning',
  stateText: text(words),
  secondary: alarmHome(1).secondary!.map((part) =>
    part.type === 'modes' ? { ...part, current: null } : part,
  ),
})

describe('an alarm one row high in the control style', () => {
  const ROW = { w: 4, h: 1 }

  it.each([
    ['is off', alarmOff(1), 'Disarmed'],
    ['is armed', alarmHome(1), 'Armed home'],
    ['is armed for a vacation', alarmVacation(1), 'Armed vacation'],
    ['is arming', panel('arming', 'Arming'), 'Arming'],
    ['is triggered', panel('triggered', 'Triggered'), 'Triggered'],
  ])('says its name and its state while it %s', async (_, one, words) => {
    show(one, ROW)

    await found('Alarm')
    screen.getByText(words)
    expect(screen.queryByRole('button', { name: /^(Disarm|Arm home)$/ })).toBeNull()
  })

  it.each([
    ROW,
    { w: 4, h: 2 },
    { w: 2, h: 2 },
  ])('says in the danger tone that it is triggered, at %o', async (cells) => {
    host.colors = { danger: 'rgb(200, 0, 0)' }
    show(panel('triggered', 'Triggered'), cells)

    await found('Triggered')

    const said = screen.getAllByTestId('alarmed-words')
    expect(said.map((one) => one.textContent)).toEqual(['Alarm', 'Triggered'])
    for (const one of said) expect(one.getAttribute('data-style')).toContain('rgb(200, 0, 0)')
  })
})

describe('a room whose values are old', () => {
  const data: RoomTileData = {
    status: 'ok',
    size: { w: 4, h: 2 },
    name: 'Living room',
    nameHidden: false,
    lines: ['1 light on'],
    lamps: { lit: true, label: 'Turn off', asks: [] },
  }

  it.each([
    [false, 1],
    [true, 0],
  ])('presses its lamps: old %s', (stale, presses) => {
    const onButton = vi.fn()
    render(<RoomTile data={{ ...data, ...(stale && { stale }) }} onButton={onButton} />)
    const lamps = screen.getByRole('button', { name: /^Turn off/ })

    fireEvent.click(lamps)

    expect(onButton).toHaveBeenCalledTimes(presses)
    expect(lamps.getAttribute('aria-disabled')).toBe(String(stale))
  })
})

describe('the sentence of a page with a device that is gone', () => {
  it('does not say everything is closed', async () => {
    const contact = tile(1, { kind: 'sensor-binary', role: 'contact', state: 'closed' })
    servePage([contact, lampOn(3)], [deviceWidget(1), deviceWidget(2), deviceWidget(3)])
    open()

    await screen.findByLabelText('1 light on.', undefined, { timeout: 3_000 })
  })
})

describe('the latest events whose camera could not be read', () => {
  it('reads the page again at a press', async () => {
    const camera = tile(1, { kind: 'camera', role: 'camera', name: 'Terrace' })
    servePage([camera], [widget('events001', 'camera-events', [1])], { w: 4, h: 2 })
    host.answers.set('pipelineAnalytics.listRecentTracks', () => ({
      tracks: [],
      nextCursor: null,
    }))
    const tiles = host.answers.get('deviceTiles.getTiles')!
    host.answers.set('deviceTiles.getTiles', broken)
    open()
    await found('Could not be read. Tap to retry')

    host.answers.set('deviceTiles.getTiles', tiles)
    fireEvent.click(screen.getByRole('button', { name: /Could not be read/ }))

    await found('Nothing seen recently')
  })
})

describe('the times of the latest events', () => {
  it.each([
    ['en-US', /^12:12\sAM Person$/],
    ['en-GB', /^00:12 Person$/],
  ])('are on the clock of the phone: %s', async (locale, caption) => {
    host.dateLocale = locale
    const midnightish = new Date()
    midnightish.setHours(0, 12, 0, 0)
    const camera = tile(1, { kind: 'camera', role: 'camera', name: 'Terrace' })
    servePage([camera], [widget('events001', 'camera-events', [1])], { w: 4, h: 2 })
    host.answers.set('pipelineAnalytics.listRecentTracks', () => ({
      tracks: [
        {
          trackId: 't1',
          deviceId: 1,
          className: 'person',
          lastSeen: midnightish.getTime(),
          active: false,
        },
      ],
      nextCursor: null,
    }))
    open()

    await found(caption)
  })
})

describe('an agenda of one row that is not whole', () => {
  it('says what was not read instead of the next event', async () => {
    servePage([], [widget('agenda01', 'agenda', [])], { w: 4, h: 1 })
    const calendar = { source: 'imported', enabled: true, writes: [], visible: true }
    host.answers.set('calendarsRead.listEvents', () => [
      {
        id: 'e1',
        calendarId: 'home',
        title: 'Dinner',
        startMs: Date.now() + 3_600_000,
        endMs: Date.now() + 7_200_000,
      },
    ])
    host.answers.set('calendarsRead.listCalendars', () => [
      { ...calendar, id: 'home', name: 'Family', color: HUE, defaultColor: HUE },
      {
        ...calendar,
        id: 'work',
        name: 'Work',
        color: HUE,
        defaultColor: HUE,
        readBlocked: { reason: 'unreachable' },
      },
    ])
    open()

    await found('Not read: Work')
  })
})

describe('what is pressed on a small line', () => {
  it('is as tall as the strip above its buttons lets it be', async () => {
    show(dimmerOn(1, 'Lamp'), { w: 4, h: 1 })

    await found('Lamp')

    // The padding over the name, the name and the gap under it; the buttons keep their 40.
    const [line] = screen.getAllByRole('button', { name: /^Lamp, / })
    expect(boxOf(line!).height).toBe(32)
  })

  it('is at least a finger tall on the line that reads the calendars again', async () => {
    servePage([], [widget('agenda01', 'agenda', [])], { w: 4, h: 3 })
    host.answers.set('calendarsRead.listEvents', () => [])
    host.answers.set('calendarsRead.listCalendars', broken)
    open()

    await found('Calendars not read, try again')

    const retry = screen.getByRole('button', { name: /Calendars not read/ })
    expect(boxOf(retry).minHeight).toBeGreaterThanOrEqual(40)
  })
})

describe('the weather before the person says their unit', () => {
  it.each([
    ['is not answered', () => new Promise(() => {})],
    ['failed', broken],
  ])('writes the degrees of the hub with their letter while it %s', async (_, preference) => {
    const now = Date.now()
    servePage([], [widget('weather1', 'weather', [])], { w: 4, h: 2 })
    host.answers.set('weatherForecast.getForecast', () => forecastAt(now))
    host.answers.set('preferences.get', preference)
    open()

    expect(
      (await screen.findAllByText('12°C', undefined, { timeout: 3_000 })).length,
    ).toBeGreaterThan(0)
    expect(screen.queryByText('12°')).toBeNull()
  })
})
