import {
  type CapCaller,
  DeviceType,
  EventCategory,
  type EventFilter,
  type IEventBus,
  type KnownEventCategory,
  type SystemEvent,
  type TypedEventFilter,
  type TypedSystemEvent,
  createEvent,
  englishLookup,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { readDoorbellCallTexts } from '../call/doorbell-call-texts.js'
import {
  type CameraLookupDevice,
  armDoorbellCalls,
  buildCallReplies,
  callerCanView,
  cameraOf,
} from '../call/doorbell-call-wiring.js'

type Handler = (event: SystemEvent) => void

interface Subscription {
  readonly categories: readonly string[]
  readonly handler: Handler
}

/** A bus that really delivers: the subscription is what is under test. */
class DeliveringBus implements IEventBus {
  private handlers: Subscription[] = []

  emit<C extends KnownEventCategory>(event: TypedSystemEvent<C>): void
  emit(event: SystemEvent): void
  emit(event: SystemEvent): void {
    for (const h of this.handlers) if (h.categories.includes(event.category)) h.handler(event)
  }

  subscribe<C extends KnownEventCategory>(
    filter: TypedEventFilter<C>,
    handler: (event: TypedSystemEvent<C>) => void,
  ): () => void
  subscribe(filter: EventFilter, handler: Handler): () => void
  subscribe(filter: EventFilter, handler: Handler): () => void {
    const wanted = filter.category
    const entry: Subscription = {
      categories: wanted === undefined ? [] : typeof wanted === 'string' ? [wanted] : [...wanted],
      handler,
    }
    this.handlers = [...this.handlers, entry]
    return () => {
      this.handlers = this.handlers.filter((h) => h !== entry)
    }
  }

  getRecent(): readonly SystemEvent[] {
    return []
  }
}

const alice: CapCaller = { userId: 'alice', isAdmin: false }
const PHONE = 31

class NotOwnerError extends Error {}

function replies(owns: boolean) {
  const order: string[] = []
  const calls = {
    answer: vi.fn(async () => {
      order.push('answer')
      return { known: true }
    }),
    decline: vi.fn(async () => {
      order.push('decline')
      return { known: true }
    }),
  }
  const gate = {
    assertOwnInstallation: vi.fn(async () => {
      order.push('gate')
      if (!owns) throw new NotOwnerError('personal-device.not-owner')
    }),
  }
  return { order, calls, gate, methods: buildCallReplies(gate, calls) }
}

const INPUT = { deviceId: PHONE, installationId: 'install-31', callId: 'call-1', caller: alice }

describe('the app answering or declining a doorbell call', () => {
  it('passes the ownership gate first, with the phone, the installation and the caller', async () => {
    const world = replies(true)
    expect(await world.methods.answerCall(INPUT)).toEqual({ known: true })
    expect(await world.methods.declineCall(INPUT)).toEqual({ known: true })
    expect(world.order).toEqual(['gate', 'answer', 'gate', 'decline'])
    expect(world.gate.assertOwnInstallation).toHaveBeenCalledWith(PHONE, 'install-31', alice)
    expect(world.calls.answer).toHaveBeenCalledWith(PHONE, 'call-1')
    expect(world.calls.decline).toHaveBeenCalledWith(PHONE, 'call-1')
  })

  it("a caller that is not the phone's installation never reaches the call", async () => {
    const world = replies(false)
    await expect(world.methods.answerCall(INPUT)).rejects.toBeInstanceOf(NotOwnerError)
    await expect(world.methods.declineCall(INPUT)).rejects.toBeInstanceOf(NotOwnerError)
    expect(world.calls.answer).not.toHaveBeenCalled()
    expect(world.calls.decline).not.toHaveBeenCalled()
  })
})

function arm() {
  const bus = new DeliveringBus()
  const disposers: (() => void | Promise<void>)[] = []
  const calls = {
    onPressed: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
  }
  armDoorbellCalls({
    eventBus: bus,
    calls,
    addDisposer: (fn) => {
      disposers.push(fn)
      return () => undefined
    },
  })
  const press = (deviceId: number): void =>
    bus.emit(
      createEvent(
        EventCategory.DoorbellOnPressed,
        { type: 'device', id: deviceId, deviceId },
        { deviceId, timestamp: 1 },
      ),
    )
  return { bus, calls, disposers, press }
}

describe('the press subscription', () => {
  it('hands every doorbell press to the service, by the device that was pressed', () => {
    const world = arm()
    world.press(700)
    world.press(701)
    expect(world.calls.onPressed.mock.calls).toEqual([[700], [701]])
  })

  it('ignores every other event', () => {
    const world = arm()
    world.bus.emit(
      createEvent(
        EventCategory.PersonalDevicePushChanged,
        { type: 'addon', id: 'provider-personal-devices' },
        { deviceId: 31, change: 'registered' },
      ),
    )
    expect(world.calls.onPressed).not.toHaveBeenCalled()
  })

  it('on stop: no press is heard any more and the service lets go of its calls', async () => {
    const world = arm()
    for (const dispose of world.disposers) await dispose()
    world.press(700)
    expect(world.calls.onPressed).not.toHaveBeenCalled()
    expect(world.calls.dispose).toHaveBeenCalledTimes(1)
  })
})

describe('the camera behind a doorbell', () => {
  const devices = new Map<number, CameraLookupDevice>([
    [615, { type: DeviceType.Camera, parentDeviceId: null }],
    [700, { type: DeviceType.Button, parentDeviceId: 615 }],
    [800, { type: DeviceType.Sensor, parentDeviceId: null }],
    [801, { type: DeviceType.Button, parentDeviceId: 800 }],
    [802, { type: DeviceType.Button, parentDeviceId: null }],
    [803, { type: DeviceType.Button, parentDeviceId: 999 }],
  ])
  const lookup = async (id: number): Promise<CameraLookupDevice | null> => devices.get(id) ?? null

  it('a camera is its own', async () => {
    expect(await cameraOf(lookup, 615)).toBe(615)
  })

  it('the child of a camera opens that camera', async () => {
    expect(await cameraOf(lookup, 700)).toBe(615)
  })

  it('neither: a child of something else, an orphan, a missing parent, an unknown device', async () => {
    expect(await cameraOf(lookup, 801)).toBeNull()
    expect(await cameraOf(lookup, 802)).toBeNull()
    expect(await cameraOf(lookup, 803)).toBeNull()
    expect(await cameraOf(lookup, 4242)).toBeNull()
  })
})

describe('a camera the caller may open (the test call)', () => {
  const camera = async (id: number) =>
    id === 615 ? { type: DeviceType.Camera, parentDeviceId: null } : null
  const seeing = (allowed: readonly string[]) =>
    vi.fn(async (_id: number, ids: readonly string[]) => ids.filter((id) => allowed.includes(id)))

  it('an administrator opens any camera without the access rules being asked', async () => {
    const usersWhoSeeDevice = seeing([])
    const admin = { userId: 'root', isAdmin: true }
    expect(await callerCanView({ getDevice: camera, usersWhoSeeDevice }, admin, 615)).toBe(true)
    expect(usersWhoSeeDevice).not.toHaveBeenCalled()
  })

  it('anyone else needs the access rules to let them see it', async () => {
    const usersWhoSeeDevice = seeing(['alice'])
    const deps = { getDevice: camera, usersWhoSeeDevice }
    expect(await callerCanView(deps, { userId: 'alice', isAdmin: false }, 615)).toBe(true)
    expect(await callerCanView(deps, { userId: 'bob', isAdmin: false }, 615)).toBe(false)
    expect(usersWhoSeeDevice).toHaveBeenCalledWith(615, ['bob'])
  })

  it('a device that is not a camera is never viewable, even for an administrator', async () => {
    const admin = { userId: 'root', isAdmin: true }
    expect(
      await callerCanView({ getDevice: camera, usersWhoSeeDevice: seeing(['root']) }, admin, 999),
    ).toBe(false)
  })
})

describe('the texts of the hub language', () => {
  it('are read from the catalog of the default language', async () => {
    const asked: string[] = []
    const texts = await readDoorbellCallTexts({
      defaultLanguage: async () => 'it',
      lookup: (language) => {
        asked.push(language)
        return (ns, key) => `${ns}|${key}`
      },
    })
    expect(asked).toEqual(['it'])
    expect(texts).toEqual({
      title: 'server|personalDevicesAddon.call.doorbellTitle',
      pressBody: 'server|personalDevicesAddon.call.pressBody',
      missedBody: 'server|personalDevicesAddon.call.missedBody',
    })
  })

  it('a language that could not be read is English, and no catalog is opened', async () => {
    const lookup = vi.fn(() => englishLookup)
    const texts = await readDoorbellCallTexts({ defaultLanguage: async () => null, lookup })
    expect(texts.pressBody).toBe('Someone is at the door')
    expect(lookup).not.toHaveBeenCalled()
  })
})
