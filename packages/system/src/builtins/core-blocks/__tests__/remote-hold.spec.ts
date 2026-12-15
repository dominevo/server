import { EMPTY_REMOTE_CONFIG, type RemoteConfig, type RemoteSendResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type HoldTimerHandle,
  type HoldTimers,
  REMOTE_HOLD_DEFAULT_PERIOD_MS,
  REMOTE_HOLD_LEASE_MS,
  REMOTE_HOLD_MAX_MS,
  REMOTE_HOLD_ROLES,
  RemoteHolds,
} from '../remote-hold.js'
import { RemoteService } from '../remote-service.js'
import { recordingLogger } from './fixtures.js'

interface Scheduled {
  at: number
  readonly every: number | null
  readonly fn: () => void
  live: boolean
}

/** Deterministic timers: nothing fires until `advance` moves the clock. */
function fakeTimers() {
  let now = 0
  const items: Scheduled[] = []
  const add = (fn: () => void, ms: number, every: number | null): HoldTimerHandle => {
    const item: Scheduled = { at: now + ms, every, fn, live: true }
    items.push(item)
    return {
      cancel: () => {
        item.live = false
      },
    }
  }
  const timers: HoldTimers = {
    every: (fn, ms) => add(fn, ms, ms),
    after: (fn, ms) => add(fn, ms, null),
  }
  const advance = (ms: number): void => {
    const end = now + ms
    for (;;) {
      const due = items.filter((i) => i.live && i.at <= end).sort((a, b) => a.at - b.at)[0]
      if (due === undefined) break
      now = due.at
      if (due.every === null) due.live = false
      else due.at += due.every
      due.fn()
    }
    now = end
  }
  return { timers, advance, live: () => items.filter((i) => i.live).length }
}

const flush = async (): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function holds(send: () => Promise<RemoteSendResult>) {
  const t = fakeTimers()
  const log = recordingLogger()
  const h = new RemoteHolds({ logger: log.logger, timers: t.timers })
  return { h, t, log: log.lines, send }
}

const SENT: RemoteSendResult = { status: 'sent', sends: 1 }
const FAILED: RemoteSendResult = { status: 'refused', reason: 'action-failed' }

describe('RemoteHolds', () => {
  it('sends at once, then every period, and counts the sends in the stop line', async () => {
    let sends = 0
    const w = holds(async () => {
      sends += 1
      return SENT
    })
    const { holdId } = w.h.start({ deviceId: 7, role: 'left', periodMs: 108, send: w.send })
    await flush()
    expect(sends).toBe(1)
    for (let i = 0; i < 3; i += 1) {
      w.t.advance(108)
      await flush()
    }
    expect(sends).toBe(4)
    w.h.stop(holdId)
    w.t.advance(1000)
    await flush()
    expect(sends).toBe(4)
    const stop = w.log.find((l) => l.message === 'remote: hold stopped')
    expect(stop?.extras?.tags).toEqual({ deviceId: 7 })
    expect(stop?.extras?.meta).toMatchObject({ reason: 'released', sent: 4, skipped: 0 })
  })

  it('skips a tick while a send is in flight and never queues it', async () => {
    let release: () => void = () => undefined
    let sends = 0
    const w = holds(() => {
      sends += 1
      if (sends === 1) {
        return new Promise<RemoteSendResult>((resolve) => {
          release = () => resolve(SENT)
        })
      }
      return Promise.resolve(SENT)
    })
    const { holdId } = w.h.start({ deviceId: 7, role: 'left', periodMs: 100, send: w.send })
    w.t.advance(100)
    w.t.advance(100)
    w.t.advance(100)
    await flush()
    expect(sends).toBe(1)
    release()
    await flush()
    w.t.advance(100)
    await flush()
    expect(sends).toBe(2)
    w.h.stop(holdId)
    const stop = w.log.find((l) => l.message === 'remote: hold stopped')
    expect(stop?.extras?.meta).toMatchObject({ skipped: 3, sent: 2 })
  })

  it('stops when the client stops renewing, and a renewal keeps it alive', async () => {
    let sends = 0
    const w = holds(async () => {
      sends += 1
      return SENT
    })
    const { holdId } = w.h.start({ deviceId: 7, role: 'left', periodMs: 100, send: w.send })
    w.t.advance(REMOTE_HOLD_LEASE_MS - 100)
    expect(w.h.renew(holdId)).toBe(true)
    w.t.advance(REMOTE_HOLD_LEASE_MS - 100)
    await flush()
    expect(w.log.some((l) => l.message === 'remote: hold stopped')).toBe(false)
    w.t.advance(200)
    await flush()
    const stop = w.log.find((l) => l.message === 'remote: hold stopped')
    expect(stop?.extras?.meta).toMatchObject({ reason: 'lease-expired' })
    const after = sends
    w.t.advance(1000)
    await flush()
    expect(sends).toBe(after)
    expect(w.h.renew(holdId)).toBe(false)
  })

  it('stops at the hard maximum even when renewed', async () => {
    const w = holds(async () => SENT)
    const { holdId } = w.h.start({ deviceId: 7, role: 'left', periodMs: 108, send: w.send })
    for (let at = 0; at < REMOTE_HOLD_MAX_MS; at += 1000) {
      w.h.renew(holdId)
      w.t.advance(1000)
      await flush()
    }
    const stop = w.log.find((l) => l.message === 'remote: hold stopped')
    expect(stop?.extras?.meta).toMatchObject({ reason: 'max-duration' })
  })

  it('replaces the hold of the same device', async () => {
    const calls: string[] = []
    const w = holds(async () => SENT)
    const first = w.h.start({
      deviceId: 7,
      role: 'left',
      periodMs: 100,
      send: async () => (calls.push('first'), SENT),
    })
    const second = w.h.start({
      deviceId: 7,
      role: 'right',
      periodMs: 100,
      send: async () => (calls.push('second'), SENT),
    })
    await flush()
    w.t.advance(100)
    await flush()
    expect(calls).toEqual(['first', 'second', 'second'])
    expect(w.h.stop(first.holdId)).toBe(false)
    expect(w.h.stop(second.holdId)).toBe(true)
    expect(w.log.find((l) => l.message === 'remote: hold stopped')?.extras?.meta).toMatchObject({
      reason: 'replaced',
    })
  })

  it('stops after 3 consecutive failed sends, not before', async () => {
    let n = 0
    const w = holds(async () => {
      n += 1
      return n === 2 ? SENT : FAILED
    })
    w.h.start({ deviceId: 7, role: 'left', periodMs: 100, send: w.send })
    await flush()
    for (let i = 0; i < 3; i += 1) {
      w.t.advance(100)
      await flush()
    }
    expect(w.log.some((l) => l.message === 'remote: hold stopped')).toBe(false)
    for (let i = 0; i < 2; i += 1) {
      w.t.advance(100)
      await flush()
    }
    expect(w.log.find((l) => l.message === 'remote: hold stopped')?.extras?.meta).toMatchObject({
      reason: 'send-failures',
    })
  })
})

describe('RemoteService.holdStart', () => {
  function service(config: RemoteConfig) {
    const t = fakeTimers()
    const calls: number[] = []
    const slice = { writes: 0 }
    const log = recordingLogger()
    const service = new RemoteService({
      store: { read: async () => config, write: async () => undefined },
      assumptions: { read: async () => null, write: async () => undefined },
      slice: { devices: async () => [], publish: async () => undefined },
      hasNative: () => false,
      plugDeviceOf: async () => {
        slice.writes += 1
        return null
      },
      invoke: async () => {
        calls.push(calls.length)
      },
      nativeFormats: async () => [],
      templateExists: async () => true,
      layoutPayloadOf: async () => null,
      isMediaPlayer: async () => true,
      reportedStatus: async () => null,
      runningState: async () => null,
      plugOn: async () => null,
      logger: log.logger,
      holdTimers: t.timers,
    })
    return { service, t, calls, slice, log: log.lines }
  }
  const binding = (extra: { holdPeriodMs?: number } = {}) => ({
    action: { kind: 'cap' as const, deviceId: 3, cap: 'ir-transmitter', method: 'send' },
    ...extra,
  })

  it('repeats the binding at the default period and a per-binding override', async () => {
    const a = service({ ...EMPTY_REMOTE_CONFIG, bindings: { left: binding() } })
    const started = await a.service.holdStart({ deviceId: 12, role: 'left' })
    expect(started).toMatchObject({ status: 'started', periodMs: REMOTE_HOLD_DEFAULT_PERIOD_MS })
    await flush()
    for (let i = 0; i < 2; i += 1) {
      a.t.advance(REMOTE_HOLD_DEFAULT_PERIOD_MS)
      await flush()
    }
    expect(a.calls).toHaveLength(3)

    const b = service({
      ...EMPTY_REMOTE_CONFIG,
      bindings: { left: binding({ holdPeriodMs: 60 }) },
    })
    expect(await b.service.holdStart({ deviceId: 12, role: 'left' })).toMatchObject({
      periodMs: 60,
    })
  })

  it('refuses a role that does not repeat and one that is not bound', async () => {
    const w = service({
      ...EMPTY_REMOTE_CONFIG,
      bindings: { power: binding(), left: binding() },
    })
    expect(await w.service.holdStart({ deviceId: 12, role: 'power' })).toMatchObject({
      status: 'refused',
      reason: 'not-repeatable',
    })
    expect(await w.service.holdStart({ deviceId: 12, role: 'up' })).toMatchObject({
      status: 'refused',
      reason: 'unbound-role',
    })
    await flush()
    expect(w.calls).toEqual([])
  })

  it('ends on holdStop and answers holdRenew false afterwards', async () => {
    const w = service({ ...EMPTY_REMOTE_CONFIG, bindings: { left: binding() } })
    const started = await w.service.holdStart({ deviceId: 12, role: 'left' })
    if (started.status !== 'started') throw new Error('expected a started hold')
    expect(await w.service.holdRenew({ holdId: started.holdId })).toEqual({ active: true })
    expect(await w.service.holdStop({ holdId: started.holdId })).toEqual({ stopped: true })
    expect(await w.service.holdRenew({ holdId: started.holdId })).toEqual({ active: false })
    await flush()
    const before = w.calls.length
    w.t.advance(1000)
    await flush()
    expect(w.calls.length).toBe(before)
  })

  async function begin(w: ReturnType<typeof service>, role = 'left') {
    const started = await w.service.holdStart({ deviceId: 12, role })
    if (started.status !== 'started') throw new Error('expected a started hold')
    await flush()
    return started
  }
  const twoKeys = {
    ...EMPTY_REMOTE_CONFIG,
    bindings: { left: binding(), power: binding() },
  }

  it('refreshes the slice once at the stop, never per tick', async () => {
    const w = service(twoKeys)
    const { holdId } = await begin(w)
    for (let i = 0; i < 4; i += 1) {
      w.t.advance(REMOTE_HOLD_DEFAULT_PERIOD_MS)
      await flush()
    }
    expect(w.calls.length).toBeGreaterThan(3)
    expect(w.slice.writes).toBe(0)
    await w.service.holdStop({ holdId })
    await flush()
    expect(w.slice.writes).toBe(1)
  })

  it('leaves no timer after shutdown', async () => {
    const w = service(twoKeys)
    await begin(w)
    w.service.shutdown()
    const before = w.calls.length
    w.t.advance(REMOTE_HOLD_MAX_MS * 2)
    await flush()
    expect(w.calls.length).toBe(before)
    expect(w.t.live()).toBe(0)
    expect(w.slice.writes).toBe(0)
  })

  it('ends the hold when the device config is saved', async () => {
    const w = service(twoKeys)
    await begin(w)
    await w.service.setConfig({ deviceId: 12, config: { ...twoKeys, bindings: {} } })
    const before = w.calls.length
    w.t.advance(1000)
    await flush()
    expect(w.calls.length).toBe(before)
    expect(w.log.some((l) => JSON.stringify(l.extras).includes('config-changed'))).toBe(true)
  })

  it('ends the hold when the device is removed, without a refresh', async () => {
    const w = service(twoKeys)
    await begin(w)
    w.service.onDeviceRemoved(12)
    const before = w.calls.length
    w.t.advance(1000)
    await flush()
    expect(w.calls.length).toBe(before)
    expect(w.slice.writes).toBe(0)
  })

  it('names holds with a random uuid', async () => {
    const w = service(twoKeys)
    const { holdId } = await begin(w)
    expect(holdId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  })

  it('a power press during a hold stops the repeats', async () => {
    const w = service(twoKeys)
    await begin(w)
    await w.service.sendCommand({ deviceId: 12, role: 'power', repeat: 1 })
    const before = w.calls.length
    w.t.advance(1000)
    await flush()
    expect(w.calls.length).toBe(before)
    expect(w.log.some((l) => JSON.stringify(l.extras).includes('superseded'))).toBe(true)
  })

  it('a media command during a hold stops the repeats', async () => {
    const w = service({
      ...EMPTY_REMOTE_CONFIG,
      bindings: { left: binding(), volume_up: binding() },
    })
    await begin(w)
    await w.service.sendMediaCommand({ deviceId: 12, command: 'volumeUp', repeat: 1 })
    const before = w.calls.length
    w.t.advance(1000)
    await flush()
    expect(w.calls.length).toBe(before)
    expect(w.log.some((l) => JSON.stringify(l.extras).includes('superseded'))).toBe(true)
  })

  it('keeps the repeatable set equal to the viewer list', () => {
    expect([...REMOTE_HOLD_ROLES].sort()).toEqual(
      [
        'up',
        'down',
        'left',
        'right',
        'volume_up',
        'volume_down',
        'channel_up',
        'channel_down',
        'rewind',
        'fast_forward',
      ].sort(),
    )
  })
})
