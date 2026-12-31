import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeviceRole, DeviceType } from '@dominevo/types'
import { EspActuatorDevice } from '../devices/esp-actuator-device.js'
import { childConfigFor } from '../esphome-child-spec.js'
import { planBoard } from '../esphome-entity-spec.js'
import { espLinkHub } from '../esphome-link-hub.js'
import type { EspState } from '../esphome-link.js'
import { EspBrokerRegistry, type EspScheduler } from '../esphome-registry.js'
import { type LogLine, captureLogger, makeCtx } from './fake-ctx.js'
import { FakeFactory, FakeLink, entity } from './fake-link.js'

const BROKER = 'esp_resend_test'

const BOARD = [
  entity({ id: 'switch-socket', type: 'switch', name: 'Socket', deviceClass: 'outlet' }),
  entity({ id: 'switch-gate', type: 'switch', name: 'Gate', deviceClass: 'outlet' }),
  entity({ id: 'switch-relay', type: 'switch' }),
  entity({ id: 'switch-restart', type: 'switch', deviceClass: 'restart' }),
  entity({ id: 'switch-led', type: 'switch', deviceClass: 'outlet', category: 'config' }),
  entity({ id: 'light-lamp', type: 'light', supportsBrightness: true }),
  entity({ id: 'light-status', type: 'light', category: 'diagnostic' }),
  entity({ id: 'cover-shutter', type: 'cover', supportsPosition: true, supportsStop: true }),
  entity({ id: 'cover-garage', type: 'cover', deviceClass: 'garage', supportsStop: true }),
  entity({ id: 'cover-gate', type: 'cover', deviceClass: 'gate', supportsStop: true }),
  entity({ id: 'cover-door', type: 'cover', deviceClass: 'door', supportsStop: true }),
  entity({ id: 'cover-plain', type: 'cover', supportsStop: true }),
  entity({ id: 'button-restart', type: 'button' }),
  entity({ id: 'number-delay', type: 'number' }),
  entity({ id: 'select-mode', type: 'select', options: ['a', 'b'] }),
]

/** Everything at rest: relays and lights off, covers closed. */
const BEFORE: readonly EspState[] = BOARD.flatMap((e): EspState[] => {
  if (e.type === 'switch' || e.type === 'light' || e.type === 'cover') {
    return [{ type: e.type, id: e.id }]
  }
  return []
})

const SOCKET_OFF: EspState = { type: 'switch', id: 'switch-socket' }
const SOCKET_ON: EspState = { type: 'switch', id: 'switch-socket', state: true }
const SHUT: EspState = { type: 'cover', id: 'cover-shutter' }

interface Provider {
  setState(input: { on: boolean }): Promise<unknown>
  setBrightness(input: { level: number }): Promise<unknown>
  open(): Promise<unknown>
  close(): Promise<unknown>
  stop(): Promise<unknown>
  press(): Promise<unknown>
  setValue(input: {
    control: { kind: 'numeric'; value: number } | { kind: 'select'; value: string }
  }): Promise<unknown>
}
const isProvider = (value: unknown): value is Provider =>
  typeof value === 'object' && value !== null

let logs: LogLine[] = []

interface Row {
  readonly name: string
  readonly location: string | null
  readonly role: string | null
}

const PLAIN: Row = { name: 'Part', location: null, role: null }

/** The provider of one capability of a device built for one entity, and the row the core holds. */
function drive(entityId: string, cap: string, row: Row | null = PLAIN): Provider {
  const plan = planBoard(BOARD).find((p) => p.entity?.id === entityId)
  if (plan === undefined) throw new Error(`no plan for ${entityId}`)
  const { ctx, providers } = makeCtx(
    { ...childConfigFor(plan, BROKER) },
    {
      type: DeviceType.Switch,
      logs,
      api: { deviceManager: { loadMeta: { query: async () => row } } },
    },
  )
  new EspActuatorDevice(ctx)
  const provider = providers.get(cap)
  if (!isProvider(provider)) throw new Error(`no ${cap} provider`)
  return provider
}

const turnOn = (): Promise<unknown> => drive('switch-socket', 'switch').setState({ on: true })

/** Let the read of the device's row, started by a command, come back. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function connect(states: readonly EspState[] = BEFORE): FakeLink {
  const link = new FakeLink(BOARD, states)
  espLinkHub.attach(BROKER, link)
  return link
}

/** The connection dies, as the registry reports it, after the hub has had its turn. */
async function lose(): Promise<void> {
  await flush()
  espLinkHub.detach(BROKER)
}

const after = (ms: number): void => {
  vi.advanceTimersByTime(ms)
}

const SENT_AGAIN = 'esphome: command sent again, the board was not heard after it'
const GIVEN_UP = 'esphome: command given up'

const reasons = (): unknown[] =>
  logs
    .filter((l) => l.message === GIVEN_UP && l.level === 'warn')
    .map((l) => JSON.parse(JSON.stringify(l.extras)).meta.reason)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  logs = []
})

afterEach(() => {
  espLinkHub.clear()
  vi.useRealTimers()
})

describe('a command the board was not heard after', () => {
  it('waits for the state of the entity, then is sent once more', async () => {
    const first = connect()
    await drive('cover-shutter', 'cover').open()
    after(50)
    await lose()
    after(1_000)
    const second = connect([])
    expect(second.commands).toEqual([])
    second.push(SHUT)

    expect(second.commands).toEqual(first.commands)
    expect(second.commands).toEqual([{ type: 'cover', id: 'cover-shutter', position: 1 }])
    const line = logs.find((l) => l.message === SENT_AGAIN)
    expect(line?.level).toBe('info')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 7 } })
  })

  it.each([
    ['switch-socket', 'switch', (p: Provider) => p.setState({ on: true })],
    ['light-lamp', 'brightness', (p: Provider) => p.setBrightness({ level: 40 })],
    ['cover-shutter', 'cover', (p: Provider) => p.open()],
  ] as const)('sends again the end state of %s (%s)', async (id, cap, run) => {
    const first = connect()
    await run(drive(id, cap))
    await lose()
    expect(connect().commands).toEqual(first.commands)
    expect(first.commands).toHaveLength(1)
  })

  it.each([
    ['switch-relay', 'switch', (p: Provider) => p.setState({ on: true })],
    ['switch-restart', 'switch', (p: Provider) => p.setState({ on: true })],
    ['switch-led', 'switch', (p: Provider) => p.setState({ on: true })],
    ['button-restart', 'button', (p: Provider) => p.press()],
    [
      'number-delay',
      'control',
      (p: Provider) => p.setValue({ control: { kind: 'numeric', value: 5 } }),
    ],
    [
      'select-mode',
      'control',
      (p: Provider) => p.setValue({ control: { kind: 'select', value: 'b' } }),
    ],
    ['cover-shutter', 'cover', (p: Provider) => p.stop()],
  ] as const)('never repeats a command of %s (%s)', async (id, cap, run) => {
    connect()
    await run(drive(id, cap))
    await lose()
    const second = connect()
    expect(second.commands).toEqual([])
  })

  it('never repeats a command of a diagnostic entity', async () => {
    connect()
    espLinkHub.command(
      BROKER,
      { type: 'light', id: 'light-status', state: true },
      {
        deviceId: 7,
        logger: captureLogger(logs),
        wayInFacts: async () => ({ names: [], roles: [], marked: false }),
      },
    )
    await lose()
    expect(connect().commands).toEqual([])
  })

  it('is not sent again when the board was heard after it', async () => {
    const first = connect()
    await turnOn()
    first.push(SOCKET_ON)
    await lose()
    expect(connect().commands).toEqual([])
  })

  it('is not taken as heard by the state of another entity', async () => {
    const first = connect()
    await turnOn()
    first.push({ type: 'cover', id: 'cover-shutter', position: 1 })
    await lose()
    expect(connect().commands).toHaveLength(1)
  })

  it.each([
    ['somebody changed it meanwhile', { ...SHUT, position: 0.4 }, 'changed-meanwhile'],
    ['it is moving', { ...SHUT, currentOperation: 1 }, 'moving'],
  ] as const)('is given up when %s', async (_why, state, reason) => {
    connect()
    await drive('cover-shutter', 'cover').open()
    await lose()
    expect(connect([state]).commands).toEqual([])
    expect(reasons()).toEqual([reason])
  })

  it('is given up when a light was dimmed meanwhile', async () => {
    const lit: EspState = { type: 'light', id: 'light-lamp', state: true, brightness: 0.8 }
    connect([lit])
    await drive('light-lamp', 'brightness').setBrightness({ level: 40 })
    await lose()
    expect(connect([{ ...lit, brightness: 0.2 }]).commands).toEqual([])
    expect(reasons()).toEqual(['changed-meanwhile'])
  })

  it('is given up when nothing was known of the entity before it', async () => {
    connect([])
    await turnOn()
    await lose()
    const second = connect([SOCKET_OFF])
    expect(second.commands).toEqual([])
    expect(reasons()).toEqual(['state-before-not-known'])
  })

  it('is given up when the entity says nothing in time', async () => {
    connect()
    await turnOn()
    await lose()
    after(1_000)
    const second = connect([])
    after(14_001)
    expect(reasons()).toEqual(['no-state-in-time'])
    second.push(SOCKET_OFF)
    expect(second.commands).toEqual([])
  })

  it('is sent again on a state at the limit of the window', async () => {
    connect()
    await turnOn()
    await lose()
    const second = connect([])
    after(15_000)
    second.push(SOCKET_OFF)
    expect(second.commands).toHaveLength(1)
  })

  it('waits for the next session when the link drops before the state', async () => {
    connect()
    await turnOn()
    await lose()
    connect([])
    await lose()
    expect(connect().commands).toHaveLength(1)
  })

  it('is given up when the board is back too late', async () => {
    connect()
    await turnOn()
    await lose()
    after(15_001)
    expect(connect().commands).toEqual([])
    expect(reasons()).toEqual(['board-back-too-late'])
  })

  it('warns when the dead link is noticed after the window', async () => {
    connect()
    await turnOn()
    after(15_001)
    await lose()
    expect(reasons()).toEqual(['link-loss-noticed-too-late'])
    expect(connect().commands).toEqual([])
  })

  it('is replaced by a newer command for the entity', async () => {
    connect()
    const cover = drive('cover-shutter', 'cover')
    await cover.open()
    await cover.stop()
    await lose()
    expect(connect().commands).toEqual([])
  })

  it('takes everything kept for the board with a command the board cannot take', async () => {
    connect()
    await turnOn()
    await drive('cover-shutter', 'cover').open()
    await lose()
    await expect(drive('button-restart', 'button').press()).rejects.toThrow(/not connected/)
    expect(connect().commands).toEqual([])
    expect(reasons()).toEqual(['command-refused-board-away', 'command-refused-board-away'])
  })

  it.each(['cover-garage', 'cover-gate', 'cover-door'])('is never a move of %s', async (id) => {
    connect()
    await drive(id, 'cover').open()
    await lose()
    expect(connect().commands).toEqual([])
  })

  it.each([
    ['an outlet named as a gate', 'switch-gate', 'switch', PLAIN],
    [
      'an outlet the operator named as a gate',
      'switch-socket',
      'switch',
      { ...PLAIN, name: 'Gate' },
    ],
    [
      'an outlet in a room named as a way in',
      'switch-socket',
      'switch',
      { ...PLAIN, location: 'Garage' },
    ],
    [
      'a cover without a class the operator marked',
      'cover-plain',
      'cover',
      { ...PLAIN, role: DeviceRole.CoverGate },
    ],
    [
      'a cover without a class named as a way in',
      'cover-plain',
      'cover',
      { ...PLAIN, name: 'Gate' },
    ],
  ] as const)('is never a move of %s', async (_what, id, cap, row) => {
    connect()
    const provider = drive(id, cap, row)
    if (cap === 'switch') await provider.setState({ on: true })
    else await provider.open()
    await lose()
    expect(connect().commands).toEqual([])
    expect(reasons()).toEqual(['opens-a-way-in'])
  })

  it('is not sent again when the row of the device cannot be read', async () => {
    connect()
    await drive('switch-socket', 'switch', null).setState({ on: true })
    await lose()
    expect(connect().commands).toEqual([])
    expect(reasons()).toEqual(['way-in-not-known'])
  })

  it('is given up when the board no longer lists the entity', async () => {
    connect()
    await turnOn()
    await lose()
    const changed = new FakeLink(BOARD.filter((e) => e.id !== 'switch-socket'))
    espLinkHub.attach(BROKER, changed)
    expect(changed.commands).toEqual([])
    expect(reasons()).toEqual(['entity-no-longer-listed'])
  })

  it('is logged as lost when the resend is lost too, and never sent a third time', async () => {
    connect()
    await turnOn()
    await lose()
    connect()
    await lose()
    expect(connect().commands).toEqual([])
    expect(reasons()).toEqual(['lost-again'])
  })
})

describe('the registry and a lost command', () => {
  const connection = { host: '192.0.2.10', port: 6053, noisePsk: '', password: '' }

  async function board(...links: FakeLink[]) {
    const queue: (() => void)[] = []
    const schedule: EspScheduler = (run) => {
      queue.push(run)
      return () => {}
    }
    const registry = new EspBrokerRegistry({
      factory: new FakeFactory(...links),
      logger: captureLogger(logs),
      schedule,
      random: () => 0.5,
    })
    await registry.createEntry('Board', connection, { id: BROKER })
    await flush()
    const reconnect = async (): Promise<void> => {
      queue.shift()?.()
      await flush()
    }
    return { registry, reconnect }
  }

  it('delivers it on the reconnect after the connection dropped', async () => {
    const first = new FakeLink(BOARD, BEFORE)
    const second = new FakeLink(BOARD, BEFORE)
    const { registry, reconnect } = await board(first, second)
    await turnOn()
    await flush()
    first.drop(null)
    await reconnect()

    expect(second.commands).toEqual([{ type: 'switch', id: 'switch-socket', state: true }])
    await registry.shutdown()
  })

  it.each([
    ['the board is removed', (r: EspBrokerRegistry) => r.removeEntry(BROKER)],
    ['the addon stops', (r: EspBrokerRegistry) => r.shutdown()],
  ])('forgets it when %s', async (_name, stop) => {
    const { registry } = await board(new FakeLink(BOARD, BEFORE))
    await turnOn()
    await flush()
    await stop(registry)
    expect(connect().commands).toEqual([])
  })

  it('forgets it when the board entry is edited', async () => {
    const second = new FakeLink(BOARD, BEFORE)
    const { registry } = await board(new FakeLink(BOARD, BEFORE), second)
    await turnOn()
    await flush()
    await registry.updateEntry(BROKER, { ...connection, port: 6054 })
    await flush()
    expect(second.commands).toEqual([])
    await registry.shutdown()
  })
})
