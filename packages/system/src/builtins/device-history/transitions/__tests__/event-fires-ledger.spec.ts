/**
 * The event-fire ledger over the REAL records engine (D1159): what one press writes,
 * what a burst collapses into, and what bounds the writes of one device.
 */
import { createRecordsAccess, type EventFire, type RecordsTransport } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../../sqlite-storage/__tests__/support/records-world.js'
import { type CapturedLog, recordingLogger } from '../../__tests__/support/real-door.js'
import { DAY_MS } from '../../time/bucket-time.js'
import {
  EventFiresLedger,
  FIRE_BURST_WINDOW_MS,
  FIRE_BURST_MAX_MS,
  FIRE_ROWS_PER_MINUTE_MAX,
} from '../event-fires-ledger.js'

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0)

let seq = 0
function fire(over: Partial<EventFire> = {}): EventFire {
  seq += 1
  return {
    deviceId: 7,
    eventType: 'single',
    data: null,
    timestamp: T0,
    seq,
    ...over,
  }
}

interface RigOptions {
  readonly failPuts?: boolean
}

async function makeRig(options: RigOptions = {}) {
  const world = makeRecordsWorld()
  await world.provider.init()
  const logs: CapturedLog[] = []
  const inner = world.transportFor('device-history')
  let puts = 0
  const transport: RecordsTransport = {
    ...inner,
    put: (input) => {
      puts += 1
      if (options.failPuts === true) return Promise.reject(new Error('disk full'))
      return inner.put(input)
    },
  }
  const armed: (() => void)[] = []
  const ledger = new EventFiresLedger({
    records: createRecordsAccess({
      owner: 'device-history',
      transport,
      secrets: null,
    }),
    logger: recordingLogger(logs),
    schedule: (run) => {
      armed.push(run)
      return () => undefined
    },
  })
  await ledger.open()
  const rows = async (deviceId = 7) =>
    (await ledger.page({ deviceId, limit: 500 })).records.map((r) => ({
      eventType: r.eventType,
      at: r.at,
      lastAt: r.lastAt,
      count: r.count,
      ...(r.sourceId !== undefined ? { sourceId: r.sourceId } : {}),
    }))
  return { ledger, logs, rows, puts: () => puts, armed }
}

describe('a single fire', () => {
  it('is written at once, as a row of one', async () => {
    const { ledger, rows } = await makeRig()
    ledger.handleEvent(fire({ timestamp: T0 }))
    await ledger.settled()
    expect(await rows()).toEqual([{ eventType: 'single', at: T0, lastAt: T0, count: 1 }])
  })

  it('names the part of the device that fired', async () => {
    const { ledger, rows } = await makeRig()
    ledger.handleEvent(fire({ sourceId: 'button_2' }))
    await ledger.settled()
    expect(await rows()).toEqual([
      {
        eventType: 'single',
        sourceId: 'button_2',
        at: T0,
        lastAt: T0,
        count: 1,
      },
    ])
  })

  it('says so when the payload is not a fire, and writes nothing', async () => {
    const { ledger, rows, logs } = await makeRig()
    ledger.handleEvent({ deviceId: 7, nonsense: true })
    await ledger.settled()
    expect(await rows()).toEqual([])
    expect(logs.some((l) => l.level === 'warn' && l.message.includes('not a fire'))).toBe(true)
  })

  it('says so, with the device, when the write fails', async () => {
    const { ledger, logs } = await makeRig({ failPuts: true })
    ledger.handleEvent(fire())
    await ledger.settled()
    const line = logs.find((l) => l.level === 'warn' && l.message.includes('was not written'))
    expect(line?.tags).toEqual({ deviceId: 7 })
  })
})

describe('coalescing', () => {
  it('uses a window of one second', () => {
    expect(FIRE_BURST_WINDOW_MS).toBe(1_000)
  })

  it('collapses the same event fired inside the window into one row with a count', async () => {
    const { ledger, rows, logs } = await makeRig()
    ledger.handleEvent(fire({ eventType: 'rotate_left', timestamp: T0 }))
    ledger.handleEvent(fire({ eventType: 'rotate_left', timestamp: T0 + 300 }))
    ledger.handleEvent(
      fire({
        eventType: 'rotate_left',
        timestamp: T0 + 300 + FIRE_BURST_WINDOW_MS - 1,
      }),
    )
    await ledger.flush()
    expect(await rows()).toEqual([
      {
        eventType: 'rotate_left',
        at: T0,
        lastAt: T0 + 300 + FIRE_BURST_WINDOW_MS - 1,
        count: 3,
      },
    ])
    const line = logs.find((l) => l.level === 'debug' && l.message.includes('coalesced'))
    expect(line?.tags).toEqual({ deviceId: 7 })
    expect(line?.meta).toMatchObject({ eventType: 'rotate_left', count: 3 })
  })

  it('starts a new row for a fire a full window after the last one', async () => {
    const { ledger, rows } = await makeRig()
    ledger.handleEvent(fire({ timestamp: T0 }))
    ledger.handleEvent(fire({ timestamp: T0 + FIRE_BURST_WINDOW_MS }))
    await ledger.flush()
    expect(await rows()).toEqual([
      {
        eventType: 'single',
        at: T0 + FIRE_BURST_WINDOW_MS,
        lastAt: T0 + FIRE_BURST_WINDOW_MS,
        count: 1,
      },
      { eventType: 'single', at: T0, lastAt: T0, count: 1 },
    ])
  })

  it('starts a new row for a different event, a different part and a different device', async () => {
    const { ledger, rows } = await makeRig()
    ledger.handleEvent(fire({ eventType: 'single', timestamp: T0 }))
    ledger.handleEvent(fire({ eventType: 'double', timestamp: T0 + 100 }))
    ledger.handleEvent(fire({ eventType: 'double', sourceId: 'b2', timestamp: T0 + 200 }))
    ledger.handleEvent(
      fire({
        eventType: 'double',
        sourceId: 'b2',
        timestamp: T0 + 250,
        deviceId: 8,
      }),
    )
    ledger.handleEvent(fire({ eventType: 'single', timestamp: T0 + 300 }))
    await ledger.flush()
    expect((await rows()).map((r) => [r.eventType, r.sourceId ?? null, r.count])).toEqual([
      ['single', null, 1],
      ['double', 'b2', 1],
      ['double', null, 1],
      ['single', null, 1],
    ])
    expect((await rows(8)).map((r) => r.count)).toEqual([1])
  })

  it('closes a burst that never pauses once it is as long as the hold allows', async () => {
    const { ledger, rows } = await makeRig()
    const step = FIRE_BURST_WINDOW_MS / 2
    const fires = Math.ceil(FIRE_BURST_MAX_MS / step) + 3
    for (let i = 0; i < fires; i += 1) ledger.handleEvent(fire({ timestamp: T0 + i * step }))
    await ledger.flush()
    const got = await rows()
    expect(got).toHaveLength(2)
    expect(got.reduce((sum, r) => sum + r.count, 0)).toBe(fires)
  })
})

describe('the write bound of one device', () => {
  it('writes a long burst once when it opens and once per flush, not once per fire', async () => {
    const { ledger, rows, puts, armed } = await makeRig()
    for (let i = 0; i < 200; i += 1) ledger.handleEvent(fire({ timestamp: T0 + i * 5 }))
    await ledger.settled()
    expect(puts()).toBe(1)
    expect(armed).toHaveLength(1)
    armed[0]?.()
    await ledger.settled()
    expect(puts()).toBe(2)
    expect((await rows())[0]?.count).toBe(200)
  })

  it('refuses the rows past the per-minute bound and says how many, with the device', async () => {
    const { ledger, rows, logs } = await makeRig()
    const fires = FIRE_ROWS_PER_MINUTE_MAX + 5
    for (let i = 0; i < fires; i += 1) {
      ledger.handleEvent(fire({ eventType: `e${i}`, timestamp: T0 + i * 10 }))
    }
    // The next minute is recorded again, and the refusals of the last one are counted.
    ledger.handleEvent(fire({ eventType: 'later', timestamp: T0 + 61_000 }))
    await ledger.flush()
    expect(await rows()).toHaveLength(FIRE_ROWS_PER_MINUTE_MAX + 1)
    const line = logs.find((l) => l.level === 'warn' && l.message.includes('not recorded'))
    expect(line?.tags).toEqual({ deviceId: 7 })
    expect(line?.meta).toMatchObject({ fires: 5 })
    expect(ledger.status().refused).toBe(5)
  })
})

describe('retention and removal', () => {
  it('sweeps the rows older than the cutoff and keeps the one AT it', async () => {
    const { ledger, rows } = await makeRig()
    ledger.handleEvent(fire({ timestamp: T0 - 3 * DAY_MS }))
    ledger.handleEvent(fire({ timestamp: T0 - DAY_MS }))
    ledger.handleEvent(fire({ timestamp: T0 }))
    await ledger.flush()
    expect(await ledger.sweep(T0 - DAY_MS)).toBe(1)
    expect((await rows()).map((r) => r.at)).toEqual([T0, T0 - DAY_MS])
  })

  it('deletes the rows of a removed device and forgets its open burst', async () => {
    const { ledger, rows } = await makeRig()
    ledger.handleEvent(fire({ timestamp: T0 }))
    ledger.handleEvent(fire({ timestamp: T0 + 10, deviceId: 8 }))
    await ledger.settled()
    expect((await ledger.countByDevice()).toSorted((a, b) => a.deviceId - b.deviceId)).toEqual([
      { deviceId: 7, count: 1 },
      { deviceId: 8, count: 1 },
    ])
    expect(await ledger.removeDevice(7)).toBe(1)
    expect(await rows()).toEqual([])
    expect(await rows(8)).toHaveLength(1)
    // A fire right after is a NEW row, not a growth of the deleted one.
    ledger.handleEvent(fire({ timestamp: T0 + 100 }))
    await ledger.flush()
    expect(await rows()).toEqual([
      { eventType: 'single', at: T0 + 100, lastAt: T0 + 100, count: 1 },
    ])
  })
})
