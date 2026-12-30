/**
 * The id of a command's wire message is the socket client's to choose. One
 * request of the same client that does not go over the socket is enough for it
 * to differ from the operation's id, and every outcome must stay the same.
 */
import { createTRPCClient, createWSClient, type TRPCWebSocketClient } from '@trpc/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackendAppRouter } from '../backend-router.js'
import { CommandDelivery } from '../command-delivery.js'
import {
  createSystem,
  isCommandOutcomeUnknownError,
  isHubNotConnectedError,
  isMessageTooLargeError,
  type System,
  type SystemConfig,
} from '../index.js'
import { freePort, gate, LocalHub } from './local-hub.js'

const socketClient = vi.hoisted(() => ({ separateWireIds: false }))

vi.mock('@trpc/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@trpc/client')>()
  const { withSeparateWireIds } = await import('./separate-wire-ids.js')
  const create: typeof actual.createWSClient = (options) => {
    const client = actual.createWSClient(options)
    return socketClient.separateWireIds ? withSeparateWireIds(client) : client
  }
  return { ...actual, createWSClient: create }
})

const RETRY_MS = 20
const SHORT_LIMIT_MS = 150
const DEADLINE_MS = 400
const UNREACHED_LIMIT_MS = 60_000
const WAIT = { timeout: 10_000, interval: 10 }
const FRONT_DOOR = 7
const MIB = 1024 * 1024

const cleanups: Array<() => void | Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function newHub(maxMessageBytes?: number): Promise<LocalHub> {
  const hub = new LocalHub(await freePort())
  cleanups.push(() => hub.stop())
  hub.maxMessageBytes = maxMessageBytes
  await hub.start()
  return hub
}

function newClient(hub: LocalHub, config: Partial<SystemConfig> = {}): System {
  const system = createSystem({
    serverUrl: hub.url,
    useWebSocket: true,
    retryDelayMs: RETRY_MS,
    maxRetryDelayMs: RETRY_MS,
    commandSendLimitMs: UNREACHED_LIMIT_MS,
    ...config,
  })
  cleanups.push(() => system.close())
  return system
}

function outcomeOf(command: Promise<unknown>): Promise<unknown> {
  return command.then(
    () => 'delivered',
    (err: unknown) => err,
  )
}

function unlock(system: System, signal?: AbortSignal, code?: string): Promise<unknown> {
  const input = { deviceId: FRONT_DOOR, ...(code === undefined ? {} : { code }) }
  return outcomeOf(system.trpcClient.lockControl.unlock.mutate(input, { signal }))
}

const logout = (system: System): Promise<unknown> =>
  outcomeOf(system.trpcClient.auth.logout.mutate())

function nextState(system: System, wanted: 'connected' | 'disconnected'): Promise<void> {
  return new Promise((resolve) => {
    const stop = system.subscribeConnectionEvents((state) => {
      if (state !== wanted) return
      stop()
      resolve()
    })
  })
}

async function dropHub(hub: LocalHub, system: System): Promise<void> {
  const disconnected = nextState(system, 'disconnected')
  await hub.stop()
  await disconnected
}

async function flushed(system: System): Promise<void> {
  await system.getMe()
  await system.getMe()
}

async function bringBack(hub: LocalHub, system: System): Promise<void> {
  const connected = nextState(system, 'connected')
  await hub.start()
  await connected
  await flushed(system)
}

/** One request over HTTP: it takes an operation id and no wire id. This hub serves no HTTP. */
async function askOverHttp(system: System): Promise<void> {
  await outcomeOf(system.trpcClient.auth.getServerName.query())
}

/** A connected client whose operation ids and wire ids have drifted apart. */
async function shifted(hub: LocalHub, config: Partial<SystemConfig> = {}): Promise<System> {
  const system = newClient(hub, config)
  await askOverHttp(system)
  await system.getMe()
  return system
}

describe.each([
  { name: 'the installed socket client', separateWireIds: false },
  { name: 'a socket client with its own wire ids', separateWireIds: true },
])('after a request over HTTP, on $name', ({ separateWireIds }) => {
  beforeEach(() => {
    socketClient.separateWireIds = separateWireIds
  })

  it('a written command outlives the send limit, and its deadline leaves it unknown', async () => {
    const hub = await newHub()
    hub.answerGate = gate()
    const system = await shifted(hub, { commandSendLimitMs: SHORT_LIMIT_MS })

    const error = await unlock(system, AbortSignal.timeout(DEADLINE_MS))

    expect(isCommandOutcomeUnknownError(error)).toBe(true)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
    hub.answerGate.open()
  })

  it('an abort after the write leaves it unknown', async () => {
    const hub = await newHub()
    hub.answerGate = gate()
    const system = await shifted(hub)
    const controller = new AbortController()

    const outcome = unlock(system, controller.signal)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    controller.abort()

    expect(isCommandOutcomeUnknownError(await outcome)).toBe(true)
    await flushed(system)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
    hub.answerGate.open()
  })

  it('a link lost before the answer leaves it unknown, and it is not sent again', async () => {
    const hub = await newHub()
    hub.answerGate = gate()
    const system = await shifted(hub)

    const outcome = unlock(system)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    await dropHub(hub, system)

    expect(isCommandOutcomeUnknownError(await outcome)).toBe(true)
    hub.answerGate.open()
    await bringBack(hub, system)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
  })

  it("the hub's refusal is the hub's own error", async () => {
    const hub = await newHub()
    hub.refusal = 'the lock is jammed'
    const system = await shifted(hub)

    const error = await unlock(system)

    expect(isHubNotConnectedError(error)).toBe(false)
    expect(isCommandOutcomeUnknownError(error)).toBe(false)
    expect(error).toMatchObject({ message: 'the lock is jammed' })
  })

  it('a command never written is not sent, and does not run when the hub returns', async () => {
    const hub = await newHub()
    const system = await shifted(hub, { commandSendLimitMs: SHORT_LIMIT_MS })
    await dropHub(hub, system)

    const outcome = unlock(system)
    await pause(SHORT_LIMIT_MS * 2)
    await bringBack(hub, system)

    expect(isHubNotConnectedError(await outcome)).toBe(true)
    expect(hub.unlocked).toEqual([])
  })

  it('a reconnect the hub asks for, with a live subscription, writes it once', async () => {
    const hub = await newHub()
    hub.answerGate = gate()
    const system = await shifted(hub)
    const heard = vi.fn()
    system.subscribeEvent('any', heard)
    await vi.waitFor(() => expect(heard).toHaveBeenCalled(), WAIT)

    const outcome = unlock(system)
    await vi.waitFor(() => expect(hub.unlocked).toEqual([FRONT_DOOR]), WAIT)
    const reconnected = nextState(system, 'connected')
    hub.askReconnect()
    await reconnected
    // The socket client refuses a query asked while it still swaps its sockets.
    await vi.waitFor(() => flushed(system), WAIT)
    hub.answerGate.open()

    // A client that keeps the old socket for it delivers the answer; one that
    // writes it again is stopped, and the outcome is unknown.
    const ended = await outcome
    expect(ended === 'delivered' || isCommandOutcomeUnknownError(ended)).toBe(true)
    await vi.waitFor(() => flushed(system), WAIT)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
  })

  it.each([
    { input: 'equal', send: (system: System) => unlock(system) },
    { input: 'no', send: (system: System) => logout(system) },
  ])('two commands in one message with $input input keep their own outcome', async ({ send }) => {
    const hub = await newHub()
    hub.answerGate = gate()
    hub.answersAtOnce = 1
    const system = await shifted(hub)

    const first = send(system)
    const second = send(system)
    expect(await first).toBe('delivered')
    await vi.waitFor(() => expect(hub.unlocked.length + hub.logouts).toBe(2), WAIT)
    await dropHub(hub, system)

    expect(isCommandOutcomeUnknownError(await second)).toBe(true)
    hub.answerGate.open()
  })

  it('a command refused for its size is named too large', async () => {
    const hub = await newHub(3 * MIB)
    const system = await shifted(hub)

    const error = await unlock(system, undefined, 'x'.repeat(6 * MIB))

    expect(isMessageTooLargeError(error)).toBe(true)
    expect(hub.unlocked).toEqual([])
  })
})

/**
 * Stands for a socket client release that no longer hands the encoder the input
 * it was given: no command can then be told apart on the wire.
 */
describe('a command whose wire message cannot be identified', () => {
  function unidentifiable(hub: LocalHub) {
    let socket: TRPCWebSocketClient | null = null
    const commands = new CommandDelivery(SHORT_LIMIT_MS, () => socket?.connection?.ws ?? null)
    const wsClient = createWSClient({
      url: hub.url.replace('http', 'ws'),
      retryDelayMs: () => RETRY_MS,
      experimental_encoder: {
        encode: (data) => {
          for (const message of Array.isArray(data) ? data : [data]) {
            const params: unknown = Reflect.get(Object(message), 'params')
            const input: unknown = Reflect.get(Object(params), 'input')
            if (typeof params === 'object' && params !== null) {
              Reflect.set(params, 'input', { ...Object(input) })
            }
          }
          return commands.encoder.encode(data)
        },
        decode: (data) => commands.encoder.decode(data),
      },
    })
    socket = wsClient
    cleanups.push(() => wsClient.close())
    return createTRPCClient<BackendAppRouter>({ links: [commands.link(wsClient)] })
  }

  it('is reported unknown, never as not sent', async () => {
    const hub = await newHub()
    hub.answerGate = gate()
    const client = unidentifiable(hub)

    const error = await outcomeOf(client.lockControl.unlock.mutate({ deviceId: FRONT_DOOR }))

    expect(isCommandOutcomeUnknownError(error)).toBe(true)
    expect(hub.unlocked).toEqual([FRONT_DOOR])
    hub.answerGate.open()
  })
})
