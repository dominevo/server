/**
 * When does a command (a tRPC mutation) reach the hub, and what is the caller
 * told when it does not? Real SDK client, real tRPC WebSocket server.
 *
 * The incident: "unlock" pressed while the hub was unreachable stayed in the
 * socket client's queue and ran when the socket came back, however much later.
 */
import { getEventListeners } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createSystem,
  isCommandOutcomeUnknownError,
  isHubNotConnectedError,
  isMessageTooLargeError,
  type System,
  type SystemConfig,
} from '../index.js'
import { FreezableRelay, freePort, gate, LocalHub } from './local-hub.js'

/** Reconnect attempts are this far apart, so a returning hub is found at once. */
const RETRY_MS = 20
/** The close code the hub uses for a session it no longer accepts. */
const SESSION_ENDED_CLOSE = 4401
/** A limit the test WAITS OUT. */
const SHORT_LIMIT_MS = 150
/** A limit no test ever reaches: whatever is rejected under it was not rejected by it. */
const UNREACHED_LIMIT_MS = 60_000
const WAIT = { timeout: 10_000, interval: 10 }
const FRONT_DOOR = 7

const cleanups: Array<() => void | Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
  vi.useRealTimers()
})

async function newHub(options: { readonly started: boolean }): Promise<LocalHub> {
  const hub = new LocalHub(await freePort())
  cleanups.push(() => hub.stop())
  if (options.started) await hub.start()
  return hub
}

function newClient(serverUrl: string, config: Partial<SystemConfig> = {}): System {
  const system = createSystem({
    serverUrl,
    useWebSocket: true,
    retryDelayMs: RETRY_MS,
    maxRetryDelayMs: RETRY_MS,
    ...config,
  })
  cleanups.push(() => system.close())
  return system
}

/** The error a command ends with, or `'delivered'`. Attached at once: no unhandled rejection. */
function outcomeOf(command: Promise<unknown>): Promise<unknown> {
  return command.then(
    () => 'delivered',
    (err: unknown) => err,
  )
}

function unlock(
  system: System,
  deviceId: number = FRONT_DOOR,
  signal?: AbortSignal,
): Promise<unknown> {
  return outcomeOf(system.trpcClient.lockControl.unlock.mutate({ deviceId }, { signal }))
}

/** How many `abort` listeners the signal still carries. */
function abortListeners(signal: AbortSignal): number {
  return getEventListeners(signal, 'abort').length
}

/** The next time the SDK reports `wanted`. Call it BEFORE what causes it. */
function nextState(system: System, wanted: 'connected' | 'disconnected'): Promise<void> {
  return new Promise((resolve) => {
    const stop = system.subscribeConnectionEvents((state) => {
      if (state !== wanted) return
      stop()
      resolve()
    })
  })
}

async function dropHub(hub: LocalHub, system: System, closeCode?: number): Promise<void> {
  const disconnected = nextState(system, 'disconnected')
  await hub.stop(closeCode)
  await disconnected
}

/** Everything queued before this call has been flushed and answered. */
async function flushed(system: System): Promise<void> {
  await system.getMe()
  await system.getMe()
}

/**
 * The hub returns, the socket is back and the queue is flushed. Nothing is asked
 * before the client's own reconnect has opened the socket: a request asked
 * earlier opens one by itself, and tRPC's pending reconnect then closes it.
 */
async function bringBack(hub: LocalHub, system: System): Promise<void> {
  const connected = nextState(system, 'connected')
  await hub.start()
  await connected
  await flushed(system)
}

describe('a command the hub never received', () => {
  it('is rejected as not connected after the limit, and never runs when the hub returns', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: SHORT_LIMIT_MS })
    await system.getMe()
    await dropHub(hub, system)

    const outcome = unlock(system)
    await new Promise((resolve) => setTimeout(resolve, SHORT_LIMIT_MS * 2))
    await bringBack(hub, system)

    expect(hub.unlocked).toEqual([])
    expect(isHubNotConnectedError(await outcome)).toBe(true)
  })

  it('never runs either when the hub was down from the start', async () => {
    const hub = await newHub({ started: false })
    const system = newClient(hub.url, { commandSendLimitMs: SHORT_LIMIT_MS })

    const outcome = unlock(system)
    await new Promise((resolve) => setTimeout(resolve, SHORT_LIMIT_MS * 2))
    await bringBack(hub, system)

    expect(hub.unlocked).toEqual([])
    expect(isHubNotConnectedError(await outcome)).toBe(true)
  })

  it('rejects every command queued in the drop, and a command after the return runs', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: SHORT_LIMIT_MS })
    await system.getMe()
    await dropHub(hub, system)

    const outcomes = [1, 2, 3].map((deviceId) => unlock(system, deviceId))
    await new Promise((resolve) => setTimeout(resolve, SHORT_LIMIT_MS * 2))
    await bringBack(hub, system)

    expect(await unlock(system, 4)).toBe('delivered')
    expect(hub.unlocked).toEqual([4])
    expect((await Promise.all(outcomes)).map(isHubNotConnectedError)).toEqual([true, true, true])
  })

  it('is not sent when the app was suspended past the limit: the wall clock counts, not the timer', async () => {
    // Only `Date` is faked, so the limit's own timer never fires — a suspended
    // phone, whose timers did not run while the hour passed.
    vi.useFakeTimers({ toFake: ['Date'] })
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()
    await dropHub(hub, system)

    const attemptFailed = nextState(system, 'disconnected')
    const outcome = unlock(system)
    await attemptFailed
    vi.setSystemTime(Date.now() + UNREACHED_LIMIT_MS)
    await bringBack(hub, system)

    expect(isHubNotConnectedError(await outcome)).toBe(true)
    expect(hub.unlocked).toEqual([])
  })

  it('is rejected at once when the app itself rebuilds the connection', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()
    await dropHub(hub, system)

    const outcome = unlock(system)
    system.reconnect()
    expect(isHubNotConnectedError(await outcome)).toBe(true)

    await bringBack(hub, system)
    expect(hub.unlocked).toEqual([])
  })
})

describe('a short drop', () => {
  it('delivers a command when the hub is back after 3 s, at the default reconnect pace', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { retryDelayMs: undefined, maxRetryDelayMs: undefined })
    await system.getMe()
    await dropHub(hub, system)

    const outcome = unlock(system)
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await hub.start()

    expect(await outcome).toBe('delivered')
    expect(hub.unlocked).toEqual([FRONT_DOOR])
  }, 15_000)

  it('delivers each command queued in it exactly once', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()
    await dropHub(hub, system)

    const attemptFailed = nextState(system, 'disconnected')
    const outcomes = [1, 2, 3].map((deviceId) => unlock(system, deviceId))
    await attemptFailed
    await bringBack(hub, system)

    expect(await Promise.all(outcomes)).toEqual(['delivered', 'delivered', 'delivered'])
    expect(hub.unlocked.toSorted()).toEqual([1, 2, 3])
  })
})

describe('a command the hub received', () => {
  it('waits for a slow answer far past the limit', async () => {
    const hub = await newHub({ started: true })
    hub.answerGate = gate()
    const system = newClient(hub.url, { commandSendLimitMs: SHORT_LIMIT_MS })
    await system.getMe()

    const outcome = unlock(system)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    await new Promise((resolve) => setTimeout(resolve, SHORT_LIMIT_MS * 2))
    hub.answerGate.open()

    expect(await outcome).toBe('delivered')
  })

  it("keeps the hub's own refusal", async () => {
    const hub = await newHub({ started: true })
    hub.refusal = 'the lock is jammed'
    const system = newClient(hub.url)

    const outcome = await unlock(system)
    expect(isHubNotConnectedError(outcome)).toBe(false)
    expect(isCommandOutcomeUnknownError(outcome)).toBe(false)
    expect(outcome).toMatchObject({ message: 'the lock is jammed' })
  })

  it('is rejected as outcome unknown when the socket drops before the answer, and is not sent again', async () => {
    const hub = await newHub({ started: true })
    hub.answerGate = gate()
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()

    const outcome = unlock(system)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    await dropHub(hub, system)

    const error = await outcome
    expect(isCommandOutcomeUnknownError(error)).toBe(true)
    expect(isHubNotConnectedError(error)).toBe(false)

    hub.answerGate.open()
    await bringBack(hub, system)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
  })

  it("carries the hub's close, so an app can still read why the socket ended", async () => {
    const hub = await newHub({ started: true })
    hub.answerGate = gate()
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()

    const outcome = unlock(system)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    await dropHub(hub, system, SESSION_ENDED_CLOSE)

    const error = await outcome
    expect(isCommandOutcomeUnknownError(error)).toBe(true)
    if (!isCommandOutcomeUnknownError(error)) return
    expect(Reflect.get(Object(error.cause), 'code')).toBe(SESSION_ENDED_CLOSE)
  })

  it('is not sent again on a new socket opened before the old one reported its close', async () => {
    const hub = await newHub({ started: true })
    hub.answerGate = gate()
    const relay = new FreezableRelay(hub.port)
    cleanups.push(() => relay.stop())
    const system = newClient(await relay.start(), { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()

    const outcome = unlock(system)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    const versionBefore = system.connectionVersion
    const reopened = new Promise<void>((resolve) => {
      system.subscribeConnectionEvents((_state, version) => {
        if (version > versionBefore) resolve()
      })
    })
    // Tells the client to reconnect, then freezes the old socket as soon as the
    // client has heard: its close handshake can no longer complete.
    const heard = new Promise<void>((resolve) => {
      system.wsClient?.connectionState.subscribe({
        next: (state) => {
          if (state.state === 'connecting') resolve()
        },
      })
    })
    hub.askReconnect()
    await heard
    relay.freeze()
    await reopened
    await flushed(system)

    expect(relay.accepted).toBe(2)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
    expect(isCommandOutcomeUnknownError(await outcome)).toBe(true)
  })
})

describe('a message larger than the hub takes', () => {
  const MIB = 1024 * 1024
  const LIMIT = 3 * MIB
  const BACK_DOOR = 8

  /** An `unlock` whose message is about `size` long. The hub does not look at the code. */
  const unlockOf = (system: System, deviceId: number, size: number): Promise<unknown> =>
    outcomeOf(system.trpcClient.lockControl.unlock.mutate({ deviceId, code: 'x'.repeat(size) }))

  async function limitedHub(): Promise<{ hub: LocalHub; system: System }> {
    const hub = await newHub({ started: false })
    hub.maxMessageBytes = LIMIT
    await hub.start()
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()
    return { hub, system }
  }

  it('rejects its command as too large, which never runs and is not sent again', async () => {
    const { hub, system } = await limitedHub()
    expect(await unlockOf(system, FRONT_DOOR, 2 * MIB)).toBe('delivered')

    const reconnected = nextState(system, 'connected')
    const error = await unlockOf(system, BACK_DOOR, 2 * LIMIT)
    expect(isMessageTooLargeError(error)).toBe(true)
    expect(isCommandOutcomeUnknownError(error)).toBe(false)

    // As in `bringBack`: a query asked before this would lose its socket to the reconnect.
    await reconnected
    await flushed(system)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
  })

  it('says it for every command in that message', async () => {
    const { hub, system } = await limitedHub()
    const outcomes = await Promise.all([
      unlock(system, FRONT_DOOR),
      unlockOf(system, BACK_DOOR, 2 * LIMIT),
    ])
    expect(outcomes.map(isMessageTooLargeError)).toEqual([true, true])
    expect(hub.unlocked).toEqual([])
  })

  it('leaves a command sent before it unknown: that one did run', async () => {
    const { hub, system } = await limitedHub()
    hub.answerGate = gate()
    const before = unlock(system, FRONT_DOOR)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)

    expect(isMessageTooLargeError(await unlockOf(system, BACK_DOOR, 2 * LIMIT))).toBe(true)
    expect(isCommandOutcomeUnknownError(await before)).toBe(true)
    hub.answerGate.open()
  })

  it('leaves both unknown when their sizes do not tell which it was', async () => {
    const { hub, system } = await limitedHub()
    hub.answerGate = gate()
    const before = unlockOf(system, FRONT_DOOR, 2 * MIB)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)

    expect(isCommandOutcomeUnknownError(await unlockOf(system, BACK_DOOR, 4 * MIB))).toBe(true)
    expect(isCommandOutcomeUnknownError(await before)).toBe(true)
    hub.answerGate.open()
  })

  it('leaves a small command unknown, whatever the close says', async () => {
    const hub = await newHub({ started: true })
    hub.answerGate = gate()
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()
    const outcome = unlock(system)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    await dropHub(hub, system, 1009)
    expect(isCommandOutcomeUnknownError(await outcome)).toBe(true)
    hub.answerGate.open()
  })
})

describe('a command its caller aborts', () => {
  it('while it is queued is rejected as not sent, and never runs when the hub returns', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()
    await dropHub(hub, system)
    const controller = new AbortController()

    const aborted = unlock(system, 1, controller.signal)
    const kept = unlock(system, 2)
    controller.abort()
    expect(isHubNotConnectedError(await aborted)).toBe(true)
    expect(abortListeners(controller.signal)).toBe(0)

    await bringBack(hub, system)
    expect(await kept).toBe('delivered')
    expect(hub.unlocked).toEqual([2])
  })

  it('before it is written on a live socket never runs', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url)
    await system.getMe()
    const controller = new AbortController()

    const outcome = unlock(system, FRONT_DOOR, controller.signal)
    controller.abort()

    expect(isHubNotConnectedError(await outcome)).toBe(true)
    await flushed(system)
    expect(hub.unlocked).toEqual([])
  })

  it('after it was written is rejected at once as outcome unknown, and is not sent again', async () => {
    const hub = await newHub({ started: true })
    hub.answerGate = gate()
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()
    const controller = new AbortController()

    const outcome = unlock(system, FRONT_DOOR, controller.signal)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    controller.abort()
    // The hub has still not answered.
    expect(isCommandOutcomeUnknownError(await outcome)).toBe(true)
    expect(abortListeners(controller.signal)).toBe(0)

    await dropHub(hub, system)
    hub.answerGate.open()
    await bringBack(hub, system)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
  })

  it('before asking is rejected without being queued', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: UNREACHED_LIMIT_MS })
    await system.getMe()
    const request = vi.spyOn(system.wsClient ?? expect.fail('no socket client'), 'request')

    const outcome = await unlock(system, FRONT_DOOR, AbortSignal.abort())

    expect(isHubNotConnectedError(outcome)).toBe(true)
    expect(request).not.toHaveBeenCalled()
    await flushed(system)
    expect(hub.unlocked).toEqual([])
  })

  it('after the answer changes nothing, and leaves no listener behind', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url)
    const controller = new AbortController()

    const outcome = unlock(system, FRONT_DOOR, controller.signal)
    expect(await outcome).toBe('delivered')
    expect(abortListeners(controller.signal)).toBe(0)
    controller.abort()

    expect(await unlock(system, 8)).toBe('delivered')
    expect(hub.unlocked).toEqual([FRONT_DOOR, 8])
  })

  it('leaves no listener behind when the limit gives it up', async () => {
    const hub = await newHub({ started: false })
    const system = newClient(hub.url, { commandSendLimitMs: SHORT_LIMIT_MS })
    const controller = new AbortController()

    const outcome = unlock(system, FRONT_DOOR, controller.signal)

    expect(abortListeners(controller.signal)).toBe(1)
    expect(isHubNotConnectedError(await outcome)).toBe(true)
    expect(abortListeners(controller.signal)).toBe(0)
  })
})

describe('a hub that accepts and then closes at once', () => {
  it('is asked less and less often', async () => {
    const hub = await newHub({ started: true })
    hub.closesOnArrival = true
    newClient(hub.url, { retryDelayMs: 100, maxRetryDelayMs: 3_000 })

    await new Promise((resolve) => setTimeout(resolve, 2_000))

    // The quick attempts, then 200, 400 and 800 ms apart. At the quick pace
    // alone (45 ms) it is about 40.
    expect(hub.connections).toBeGreaterThan(5)
    expect(hub.connections).toBeLessThanOrEqual(9)
  })
})

describe('what is not a command', () => {
  it('a query asked in the drop waits past the limit and is answered when the hub returns', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: SHORT_LIMIT_MS })
    await system.getMe()
    await dropHub(hub, system)

    const answer = outcomeOf(system.getMe())
    await new Promise((resolve) => setTimeout(resolve, SHORT_LIMIT_MS * 2))
    await hub.start()

    expect(await answer).toBe('delivered')
    expect(hub.queries).toBe(2)
  })

  it('a subscription resumes on the new socket', async () => {
    const hub = await newHub({ started: true })
    const system = newClient(hub.url, { commandSendLimitMs: SHORT_LIMIT_MS })
    const heard = vi.fn()
    system.subscribeEvent('any', heard)
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1), WAIT)
    await dropHub(hub, system)
    await new Promise((resolve) => setTimeout(resolve, SHORT_LIMIT_MS * 2))
    await hub.start()

    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(2), WAIT)
    expect(hub.subscriptions).toBe(2)
  })
})
