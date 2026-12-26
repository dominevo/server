/**
 * Whole reports over the real history (planning#1629): what the recorder leaves out, and what
 * proves that a part which said nothing for hours is at rest and not dead.
 */
import { type EnergySystemStatus, siteFor, sunTimes } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { queuedResult } from '../../__tests__/enqueue-fixtures.js'
import type { NcOutbox } from '../../outbox.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { NcDeviceReportProducer } from '../device-report-producer.js'
import type { NcDeviceReportRule } from '../device-report-rule.js'
import {
  DAY,
  DEVICE,
  type Flow,
  HOUR,
  MINUTE,
  openWorld,
  type Unheard,
  type World,
} from './real-history.js'

type EnqueueBatch = Parameters<NcOutbox['enqueue']>[0]

/** A round place in central Europe. */
const SITE = { latitude: 45, longitude: 10 }
const site = siteFor({ location: SITE, timeZone: 'Europe/Berlin' })

/** A clear day of a 4 kW roof: the watts follow the height of the sun. */
function clearSky(peakW: number) {
  return (t: number): number => {
    const day = sunTimes(SITE.latitude, SITE.longitude, new Date(t))
    if (day === null || t <= day.rise || t >= day.set) return 0
    const watts = peakW * Math.sin((Math.PI * (t - day.rise)) / (day.set - day.rise)) ** 1.5
    return watts < 15 ? 0 : Math.round(watts)
  }
}
/** A house that is never still: a fridge, the lights, a dinner. */
const house = (t: number): number =>
  300 + (Math.floor(t / (20 * MINUTE)) % 3) * 90 + (new Date(t).getUTCHours() === 18 ? 1500 : 0)

let world: World | null = null
afterEach(async () => {
  await world?.close()
  world = null
})

interface ReportOptions {
  readonly end: number
  readonly live?: () => Promise<EnergySystemStatus | null>
  readonly hasSite?: boolean
  readonly windowHours?: number
  readonly lateMs?: number
}

async function reportOf(own: World, options: ReportOptions) {
  const { end, live, hasSite = false, windowHours = 24, lateMs = MINUTE } = options
  const enqueue = vi.fn(async (_batch: EnqueueBatch) => queuedResult(1))
  const info = vi.fn()
  const warn = vi.fn()
  const logger = {
    info,
    warn,
    debug: vi.fn(),
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  const minute = 21 * 60
  const rule: NcDeviceReportRule = {
    id: 'dr-1',
    name: 'Energy',
    enabled: true,
    schedule: {
      windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: minute - 5, endMinute: minute }],
      timezone: new Date(end).getUTCHours() === 20 ? 'Europe/Berlin' : 'Etc/GMT-2',
    },
    deviceId: DEVICE,
    cap: 'energy-system',
    preset: 'energy-summary',
    windowHours,
    attachChart: false,
    targets: [{ targetId: 'phone' }],
    priority: 3,
    createdBy: 'u',
    createdAt: 0,
    updatedAt: 0,
  }
  const producer = new NcDeviceReportProducer({
    store: {
      listEnabled: () => [rule],
      markGenerated: vi.fn(async () => rule),
    },
    outbox: { enqueue },
    history: own.port,
    texts: new NcTextCatalog({ language: 'en' }),
    deviceName: () => 'System',
    logger,
    now: () => end + lateMs,
    timeZone: () => 'UTC',
    ...(live !== undefined ? { liveReading: live } : {}),
    ...(hasSite && site !== null ? { site: () => site } : {}),
  })
  await producer.tick()
  const payload = enqueue.mock.calls[0]?.[0]?.[0]?.payload
  const rows = Object.values(payload?.content?.data.collections ?? {}).flat()
  const figures = rows.filter((row) => 'label' in row)
  const compared = figures.filter((row) => 'detail' in row).length
  const steps = rows.filter((row) => 'time' in row)
  const textOf = (row: (typeof rows)[number] | undefined, field: string): string => {
    const cell = row?.[field]
    return cell !== undefined && 'v' in cell ? String(cell.v) : ''
  }
  return {
    body: payload?.template?.body ?? '',
    content: JSON.stringify(payload?.content ?? null),
    title: textOf(steps[0], 'title'),
    sun: steps.map((row) => textOf(row, 'text')),
    house: steps.map((row) => textOf(row, 'value')),
    compared: compared === figures.length ? 'all' : compared === 0 ? 'none' : 'some',
    reasons: info.mock.calls.flatMap(([text, meta]) =>
      String(text).includes('no comparison') ? [String(meta?.meta?.reason)] : [],
    ),
    warn,
  }
}

/** 21:00 in central Europe, winter. */
const DECEMBER = Date.UTC(2026, 11, 10, 20)
/** 21:00 two hours east of UTC, summer. */
const JULY = Date.UTC(2026, 6, 10, 19)
const live = (own: World) => async () => own.live()

async function december(flow: (t: number) => Flow, days = 3): Promise<World> {
  world = await openWorld(DECEMBER - days * DAY)
  await world.run(DECEMBER - days * DAY, DECEMBER + MINUTE, flow)
  return world
}

describe('a healthy December day at 21:00', () => {
  const sky = clearSky(1800)

  it('has no n/a and is compared, by the sunset of the hub when the inverter sleeps', async () => {
    const asleep = (t: number) => (sky(t) === 0 ? null : sky(t))
    const own = await december((t) => ({ sun: asleep(t), house: house(t) }))
    const report = await reportOf(own, { end: DECEMBER, hasSite: true, live: live(own) })
    expect(report.reasons).toEqual([])
    expect(report.compared).toBe('all')
    expect(`${report.body}${report.content}`).not.toContain('n/a')
    expect(report.sun[5]).toMatch(/^Sun \d+ W$/)
  })

  it('has no n/a and is compared, by the live reading when the hub has no site', async () => {
    const own = await december((t) => ({ sun: sky(t), house: house(t) }))
    const report = await reportOf(own, { end: DECEMBER, live: live(own) })
    expect(report.reasons).toEqual([])
    expect(report.compared).toBe('all')
    expect(`${report.body}${report.content}`).not.toContain('n/a')
  })

  it('keeps n/a with neither', async () => {
    const own = await december((t) => ({ sun: sky(t), house: house(t) }))
    const report = await reportOf(own, { end: DECEMBER })
    expect(report.sun[5]).toBe('Sun n/a')
    expect(report.reasons[0]).toContain('solar')
  })
})

describe('a sun meter that was dead from 04:00 to 12:00', () => {
  it('is n/a for those hours and compared with nothing', async () => {
    const sky = clearSky(2500)
    const dead = (t: number) => t >= DECEMBER - 16 * HOUR && t < DECEMBER - 8 * HOUR
    const own = await december((t) => ({ sun: dead(t) ? null : sky(t), house: house(t) }))
    const report = await reportOf(own, { end: DECEMBER, hasSite: true, live: live(own) })
    // Parts of four hours from 20:00 UTC: 04:00 is the third.
    expect(report.sun.slice(2, 4)).toEqual(['Sun n/a', 'Sun n/a'])
    expect(report.compared).toBe('none')
    expect(report.reasons[0]).toContain('solar')
  })
})

describe.each<Unheard>(['power', 'all'])('a part that worked unheard (%s)', (what) => {
  const sky = clearSky(2500)
  const between = (t: number, fromHour: number, toHour: number): boolean =>
    t >= DECEMBER + (fromHour - 20) * HOUR && t < DECEMBER + (toHour - 20) * HOUR

  it.each([true, false])('is no sun at rest, back after dark (site: %s)', async (hasSite) => {
    const own = await december((t) => ({
      sun: sky(t),
      house: house(t),
      ...(between(t, 4, 18) ? { unheard: { sun: what } } : {}),
    }))
    const report = await reportOf(own, { end: DECEMBER, hasSite, live: live(own) })
    expect(report.body).toContain('Produced 12.3 kWh')
    // Parts of four hours from 20:00 UTC: up to 16:00 nothing tells the night from the outage.
    expect(report.sun.slice(0, 5)).toEqual(Array.from({ length: 5 }, () => 'Sun n/a'))
    expect(report.compared).toBe('none')
    expect(report.reasons[0]).toContain('solar')
    expect(report.body).toMatch(/[Ss]olar peak: n\/a/)
  })

  it('is no sun that rose, back at dusk under 200 W', async () => {
    const own = await december((t) => ({
      sun: sky(t),
      house: house(t),
      ...(between(t, 4, 15.2) ? { unheard: { sun: what } } : {}),
    }))
    const report = await reportOf(own, { end: DECEMBER })
    expect(report.sun.slice(2, 4)).toEqual(['Sun n/a', 'Sun n/a'])
    expect(report.compared).toBe('none')
    expect(report.reasons[0]).toContain('solar')
  })

  it('is no heat pump at rest: the house is drawn without it', async () => {
    const own = await december((t) => ({
      sun: sky(t),
      house: house(t),
      pump: between(t, 8, 12) ? 1125 : 0,
      ...(between(t, 8, 12) ? { unheard: { pump: what } } : {}),
    }))
    const report = await reportOf(own, { end: DECEMBER, hasSite: true, live: live(own) })
    expect(report.body).toContain('Heat pump: 4.5 kWh')
    expect(report.title).toBe('Average power, sun and house without the heat pump')
  })
})

describe('an idle winter battery', () => {
  it('is compared, with a dark day that exported nothing', async () => {
    const own = await december((t) => ({ sun: clearSky(250)(t), house: house(t), battery: 0 }), 6)
    const report = await reportOf(own, { end: DECEMBER, hasSite: true, live: live(own) })
    expect(report.reasons).toEqual([])
    expect(report.compared).toBe('all')
    expect(`${report.body}${report.content}`).not.toContain('n/a')
  })
})

describe('a grid that took nothing back for four days (planning#1659)', () => {
  /** The roof covers more than the house on the first day only. */
  const start = DECEMBER - 5 * DAY
  const flow =
    (load: (t: number) => number) =>
    (t: number): Flow => ({
      sun: clearSky(t < start + DAY ? 3000 : 200)(t),
      house: load(t),
      pump: 0,
    })

  it.each<readonly [string, (t: number) => number]>([
    // Covered before planning#1659 too (planning#1629): kept so that it stays so.
    ['whose power moves (non-regression)', house],
    [
      // Within the 50 W of the recorder: no power row, and the import counter goes on.
      'whose power is steady for hours before the end',
      (t) => (t > DECEMBER - 3 * HOUR ? 400 : house(t)),
    ],
  ])('%s: it exported 0 kWh, and the shares are worked out', async (_name, load) => {
    const own = await december(flow(load), 5)
    const report = await reportOf(own, { end: DECEMBER, hasSite: true, live: live(own) })
    expect(report.body).toContain('Exported to the grid: 0 kWh')
    expect(report.body).not.toContain('n/a')
  })

  /** Only the import counter speaks for the grid here: that is no evidence about its power. */
  it.each<readonly [string, (own: World) => Partial<Pick<World, 'port' | 'live'>>]>([
    [
      'could not be read',
      ({ port }) => ({
        port: {
          ...port,
          query: async (asked) => {
            if (asked.key.endsWith('grid.powerW')) throw new Error('read down')
            return port.query(asked)
          },
        },
      }),
    ],
    [
      'was read in part',
      ({ port }) => ({
        port: {
          ...port,
          query: async (asked) => ({
            ...(await port.query(asked)),
            truncated: asked.key.endsWith('grid.powerW'),
          }),
        },
      }),
    ],
    [
      'is not recorded',
      ({ port }) => ({
        port: {
          ...port,
          listSeries: async (id) =>
            (await port.listSeries(id)).filter(({ key }) => !key.endsWith('grid.powerW')),
        },
      }),
    ],
    [
      'is not said now',
      (own) => ({
        live: () => {
          const now = own.live()
          return { ...now, grid: now.grid && { ...now.grid, powerW: null } }
        },
      }),
    ],
  ])('is unknown when the power of the grid %s', async (_name, change) => {
    const own = await december(flow(house), 5)
    const changed = { ...own, ...change(own) }
    const report = await reportOf(changed, { end: DECEMBER, hasSite: true, live: live(changed) })
    expect(report.body).toContain('Exported to the grid: n/a')
  })

  it('is unknown when the counter says something else now, or nothing', async () => {
    const own = await december(flow(house), 5)
    for (const exportKwh of [own.live().grid?.exportKwh ?? 0, null]) {
      const now = own.live()
      const grid = now.grid && { ...now.grid, exportKwh: exportKwh && exportKwh + 0.01 }
      const report = await reportOf(own, { end: DECEMBER, live: async () => ({ ...now, grid }) })
      expect(report.body).toContain('Exported to the grid: n/a')
    }
  })
})

describe('a heat pump off since spring', () => {
  async function july(offDays: number, during: (t: number) => number | null = () => 0) {
    const sky = clearSky(3800)
    const start = JULY - offDays * DAY
    world = await openWorld(start)
    const flow = (pump: (t: number) => number | null) => (t: number) => ({
      sun: sky(t),
      house: house(t),
      pump: pump(t),
    })
    await world.run(
      start,
      start + 2 * HOUR,
      flow((t) => (t < start + HOUR ? 900 : 0)),
    )
    await world.run(JULY - 3 * DAY, JULY + MINUTE, flow(during))
    return world
  }

  it.each([20, 80])('for %i days: the curve is full and it used 0 kWh', async (days) => {
    const own = await july(days)
    const report = await reportOf(own, { end: JULY, hasSite: true, live: live(own) })
    expect(report.body).toContain('Heat pump: 0 kWh')
    expect(report.house.every((line) => /^House [\d.,]+ k?W$/.test(line))).toBe(true)
    expect(report.title).toBe('Average power, sun and house')
    expect(`${report.body}${report.content}`).not.toContain('n/a')
    expect(report.compared).toBe('all')
  })

  it('that answers nothing any more is unknown, and the house is drawn alone', async () => {
    const own = await july(20, () => null)
    const report = await reportOf(own, { end: JULY, hasSite: true, live: live(own) })
    expect(report.body).toContain('Heat pump: n/a')
    expect(report.title).toBe('Average power, sun and house without the heat pump')
    expect(report.house.every((line) => /^House [\d.,]+ k?W$/.test(line))).toBe(true)
  })

  it.each<readonly [string, (now: EnergySystemStatus) => EnergySystemStatus, number]>([
    ['was read too long ago', (now) => ({ ...now, lastFetchedAt: JULY - HOUR }), MINUTE],
    [
      'has another power',
      (now) => ({ ...now, heatPump: { powerW: 60, energyKwh: 200.9, todayKwh: null } }),
      MINUTE,
    ],
    [
      'has a counter that went on',
      (now) => ({ ...now, heatPump: { powerW: 0, energyKwh: 230, todayKwh: null } }),
      MINUTE,
    ],
    [
      'comes long after the window',
      (now) => ({ ...now, lastFetchedAt: JULY + 5 * HOUR }),
      5 * HOUR,
    ],
  ])('is not proven at rest by a live reading that %s', async (_name, change, lateMs) => {
    const own = await july(20)
    const report = await reportOf(own, {
      end: JULY,
      live: async () => change(own.live()),
      lateMs,
    })
    expect(report.body).toContain('Heat pump: n/a')
  })

  it('a live reading that fails or hangs costs the proof, one warning and no delay', async () => {
    const own = await july(20)
    const failed = await reportOf(own, {
      end: JULY,
      live: async () => {
        throw new Error('hub busy')
      },
    })
    expect(failed.body).toContain('Heat pump: n/a')
    expect(failed.warn).toHaveBeenCalledTimes(1)
    const hung = await reportOf(own, { end: JULY, live: () => new Promise(() => undefined) })
    expect(hung.body).toContain('Heat pump: n/a')
    expect(hung.warn).toHaveBeenCalledTimes(1)
  })
})

describe('a week, read in hours', () => {
  const sky = clearSky(4000)
  const week = async (sun: (t: number) => number | null) => {
    world = await openWorld(JULY - 15 * DAY)
    await world.run(
      JULY - 15 * DAY,
      JULY + 5 * MINUTE,
      (t) => ({ sun: sun(t), house: house(t) }),
      5 * MINUTE,
    )
    return world
  }

  it('is compared: the first hour of a summer sun is not a sun that was away', async () => {
    const own = await week(sky)
    const report = await reportOf(own, {
      end: JULY,
      windowHours: 168,
      hasSite: true,
      live: live(own),
    })
    expect(report.reasons).toEqual([])
    expect(report.compared).toBe('all')
  })

  it('is not, when the sun came back at noon', async () => {
    const dead = (t: number) => t >= JULY - 64 * HOUR && t < JULY - 56 * HOUR
    const own = await week((t) => (dead(t) ? null : sky(t)))
    const report = await reportOf(own, {
      end: JULY,
      windowHours: 168,
      hasSite: true,
      live: live(own),
    })
    expect(report.compared).toBe('none')
    expect(report.reasons[0]).toContain('solar')
  })
})
