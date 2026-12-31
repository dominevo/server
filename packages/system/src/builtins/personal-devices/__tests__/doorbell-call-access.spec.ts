import {
  EventCategory,
  type EventFilter,
  type KnownEventCategory,
  type SystemEvent,
  type TypedEventFilter,
  type TypedSystemEvent,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { DOORBELL_ACCESS_REFRESH_MS, DoorbellCallAccess } from '../call/doorbell-call-access.js'
import type { CallPhone } from '../call/doorbell-call-service.js'
import { armDoorbellAccess, phonesNotBack } from '../call/doorbell-call-wiring.js'
import { spyLogger } from './push-test-support.js'

const DOORBELL = 700
const PHONE: CallPhone = { deviceId: 31, userId: 'u-alice', name: 'First' }

function gateOf(): { readonly opened: Promise<void>; open(): void } {
  let open = (): void => {}
  const opened = new Promise<void>((resolve) => {
    open = () => resolve()
  })
  return { opened, open: () => open() }
}

/** Keeps the last subscription and what it was for. */
class MetaBus {
  category: EventFilter['category'] = undefined
  fire = (): void => {}
  stopped = false

  subscribe<C extends KnownEventCategory>(
    filter: TypedEventFilter<C>,
    handler: (event: TypedSystemEvent<C>) => void,
  ): () => void
  subscribe(filter: EventFilter, handler: (event: SystemEvent) => void): () => void
  subscribe(filter: EventFilter, handler: (event: SystemEvent) => void): () => void {
    this.category = filter.category
    this.fire = () => handler(Object.create(null))
    return () => {
      this.stopped = true
    }
  }
}

function world() {
  const state = {
    owner: 'u-alice' as string | null,
    seeing: ['u-alice'] as string[],
    fail: false,
  }
  const logger = spyLogger()
  const usersWhoSeeDevice = vi.fn(async (_deviceId: number, userIds: readonly string[]) => {
    if (state.fail) throw new Error('hub down')
    return userIds.filter((id) => state.seeing.includes(id))
  })
  const access = new DoorbellCallAccess({
    logger,
    doorbells: () => [DOORBELL],
    phones: () => [PHONE],
    ownerOf: async () => {
      if (state.fail) throw new Error('hub down')
      return state.owner
    },
    usersWhoSeeDevice,
  })
  return { state, logger, access, usersWhoSeeDevice }
}

describe('who may see each doorbell, held in memory', () => {
  it('rings while nothing is known, and follows each answer', async () => {
    const w = world()
    expect(w.access.mayRing(DOORBELL, PHONE)).toBe(true)
    w.state.seeing = []
    await w.access.refresh()
    expect(w.access.mayRing(DOORBELL, PHONE)).toBe(false)
    w.state.seeing = ['u-alice']
    await w.access.refresh()
    expect(w.access.mayRing(DOORBELL, PHONE)).toBe(true)
  })

  it('decides by who owns the phone now, not by who registered it', async () => {
    const w = world()
    w.state.owner = 'u-carol'
    await w.access.refresh()
    expect(w.access.mayRing(DOORBELL, PHONE)).toBe(false)
  })

  it('keeps the last known answer when a refresh fails', async () => {
    const w = world()
    w.state.seeing = []
    await w.access.refresh()
    w.state.fail = true
    await w.access.refresh()
    expect(w.access.mayRing(DOORBELL, PHONE)).toBe(false)
    expect(w.logger.warn).toHaveBeenCalled()
  })

  it('reads again when asked while a read is out, so the older answer does not stay', async () => {
    const w = world()
    const gate = gateOf()
    w.usersWhoSeeDevice.mockImplementationOnce(async () => {
      await gate.opened
      return ['u-alice']
    })
    const first = w.access.refresh()
    w.state.seeing = []
    const second = w.access.refresh()
    gate.open()
    await Promise.all([first, second])
    expect(w.access.mayRing(DOORBELL, PHONE)).toBe(false)
  })

  it('is refreshed by a list change, a device change and the period, until the addon stops', () => {
    const refresh = vi.fn(async () => {})
    let changed = (): void => {}
    const bus = new MetaBus()
    let tick = (): void => {}
    const stopped: string[] = []
    const disposers: (() => void | Promise<void>)[] = []
    armDoorbellAccess({
      access: { refresh },
      lists: {
        onChanged: (listener) => {
          changed = listener
        },
      },
      eventBus: bus,
      every: (ms, run) => {
        expect(ms).toBe(DOORBELL_ACCESS_REFRESH_MS)
        tick = run
        return () => stopped.push('period')
      },
      addDisposer: (fn) => {
        disposers.push(fn)
        return () => {}
      },
    })
    expect(bus.category).toBe(EventCategory.DeviceMetaChanged)
    changed()
    bus.fire()
    tick()
    expect(refresh).toHaveBeenCalledTimes(3)
    for (const dispose of disposers) void dispose()
    expect(bus.stopped).toBe(true)
    expect(stopped).toEqual(['period'])
  })
})

describe('whether a phone of a person is not back yet', () => {
  const rows = [
    { id: 31, type: 'personal-device', parentDeviceId: null },
    { id: 32, type: 'personal-device', parentDeviceId: null },
    { id: 90, type: 'sensor', parentDeviceId: 32 },
  ]
  const reads = (live: readonly number[], userOf: Record<number, string>) => ({
    listRows: async () => rows,
    isLive: (id: number) => live.includes(id),
    registeredBy: async (id: number) => userOf[id],
  })

  it('is true only for a persisted phone of theirs that is not live', async () => {
    const userOf = { 31: 'u-alice', 32: 'u-alice' }
    expect(await phonesNotBack(reads([31], userOf), 'u-alice')).toBe(true)
    expect(await phonesNotBack(reads([31, 32], userOf), 'u-alice')).toBe(false)
    expect(await phonesNotBack(reads([31], { 31: 'u-alice', 32: 'u-carol' }), 'u-alice')).toBe(
      false,
    )
  })

  it('is true when who registered the missing phone is not written', async () => {
    expect(await phonesNotBack(reads([31], {}), 'u-alice')).toBe(true)
  })
})
