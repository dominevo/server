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
  entity({ id: 'switch-relay', type: 'switch' }),
  entity({ id: 'light-lamp', type: 'light', supportsBrightness: true }),
  entity({ id: 'cover-shutter', type: 'cover', supportsPosition: true, supportsStop: true }),
  entity({ id: 'cover-garage', type: 'cover', deviceClass: 'garage', supportsStop: true }),
  entity({ id: 'cover-gate', type: 'cover', deviceClass: 'gate', supportsStop: true }),
  entity({ id: 'cover-door', type: 'cover', deviceClass: 'door', supportsStop: true }),
  entity({ id: 'button-restart', type: 'button' }),
  entity({ id: 'number-delay', type: 'number' }),
  entity({ id: 'select-mode', type: 'select', options: ['a', 'b'] }),
  entity({ id: 'switch-gate', type: 'switch', name: 'Gate' }),
  entity({ id: 'switch-socket', type: 'switch', name: 'Socket' }),
  entity({ id: 'cover-plain', type: 'cover', supportsStop: true }),
]

/** What the board said before the command: a closed, still shutter and an off relay. */
const BEFORE: readonly EspState[] = [
  { type: 'switch', id: 'switch-relay' },
  { type: 'cover', id: 'cover-shutter' },
]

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
  vi.setSystemTime(Date.now() + ms)
}

const messages = (level: string): string[] =>
  logs.filter((l) => l.level === level).map((l) => l.message)

const SENT_AGAIN = 'esphome: command sent again, the board was not heard after it'
const GIVEN_UP = 'esphome: command given up'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  logs = []
})

afterEach(() => {
  espLinkHub.clear()
  vi.useRealTimers()
})

describe('a command the board was not heard after', () => {
  it('is sent once more when the board is back, and says so for the device', async () => {
    const first = connect()
    await drive('cover-shutter', 'cover').close()
    after(50)
    await lose()
    after(1_000)
    const second = connect([])

    expect(second.commands).toEqual(first.commands)
    expect(second.commands).toEqual([{ type: 'cover', id: 'cover-shutter', position: 0 }])
    const line = logs.find((l) => l.message === SENT_AGAIN)
    expect(line?.level).toBe('info')
    expect(line?.extras).toMatchObject({ tags: { deviceId: 7 } })
  })

  it.each([
    ['switch-relay', 'switch', (p: Provider) => p.setState({ on: true })],
    ['light-lamp', 'brightness', (p: Provider) => p.setBrightness({ level: 40 })],
    ['cover-shutter', 'cover', (p: Provider) => p.stop()],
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
  ] as const)('sends again the end state of %s (%s)', async (id, cap, run) => {
    const first = connect()
    await run(drive(id, cap))
    await lose()
    expect(connect([]).commands).toEqual(first.commands)
  })

  it('is not sent again when the board was heard after it', async () => {
    const first = connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    first.push({ type: 'switch', id: 'switch-relay', state: true })
    await lose()
    expect(connect([]).commands).toEqual([])
  })

  it('is not sent again after the user reversed it at the wall within the window', async () => {
    const first = connect()
    await drive('cover-shutter', 'cover').close()
    after(3_000)
    first.push({ type: 'cover', id: 'cover-shutter', position: 1 })
    await lose()
    expect(connect([]).commands).toEqual([])
  })

  it('is not taken as heard by the state of another entity', async () => {
    const first = connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    first.push({ type: 'cover', id: 'cover-shutter', position: 1 })
    await lose()
    expect(connect([]).commands).toHaveLength(1)
  })

  it('is not sent again when the board already reports the target', async () => {
    connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    await lose()
    expect(connect([{ type: 'switch', id: 'switch-relay', state: true }]).commands).toEqual([])
  })

  it('is sent again at the limit of the window', async () => {
    connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    await lose()
    after(15_000)
    expect(connect([]).commands).toHaveLength(1)
  })

  it('is given up when the board is back too late', async () => {
    connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    await lose()
    after(15_001)
    expect(connect([]).commands).toEqual([])
    const line = logs.find((l) => l.message === GIVEN_UP)
    expect(line?.level).toBe('warn')
    expect(line?.extras).toMatchObject({
      tags: { deviceId: 7 },
      meta: { reason: 'board-back-too-late' },
    })
  })

  it('counts the window from the first send, not from the loss', async () => {
    connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    after(14_000)
    await lose()
    after(2_000)
    expect(connect([]).commands).toEqual([])
  })

  it('is replaced by a newer command for the entity', async () => {
    connect()
    const cover = drive('cover-shutter', 'cover')
    await cover.open()
    await cover.stop()
    await lose()
    expect(connect([]).commands).toEqual([{ type: 'cover', id: 'cover-shutter', stop: true }])
  })

  it('is dropped by a newer command the board cannot take, which still fails', async () => {
    connect()
    const cover = drive('cover-shutter', 'cover')
    await cover.open()
    await lose()
    await expect(cover.stop()).rejects.toThrow(/not connected/)
    expect(connect([]).commands).toEqual([])
    expect(messages('warn')).toContain(GIVEN_UP)
  })

  it('is never a button press', async () => {
    connect()
    await drive('button-restart', 'button').press()
    await lose()
    expect(connect([]).commands).toEqual([])
  })

  it.each(['cover-garage', 'cover-gate', 'cover-door'])('is never a move of %s', async (id) => {
    connect()
    const cover = drive(id, 'cover')
    await cover.open()
    await cover.stop()
    await lose()
    expect(connect([]).commands).toEqual([])
  })

  it.each([
    ['a relay named as a gate', 'switch-gate', 'switch', PLAIN],
    ['a relay the operator named as a gate', 'switch-relay', 'switch', { ...PLAIN, name: 'Gate' }],
    [
      'a relay in a room named as a way in',
      'switch-relay',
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
    expect(connect([]).commands).toEqual([])
  })

  it.each([
    ['an ordinary socket', 'switch-socket', 'switch', { ...PLAIN, name: 'Socket' }],
    ['an ordinary shutter', 'cover-plain', 'cover', { ...PLAIN, name: 'Shutter' }],
  ] as const)('is still a move of %s', async (_what, id, cap, row) => {
    connect()
    const provider = drive(id, cap, row)
    if (cap === 'switch') await provider.setState({ on: true })
    else await provider.open()
    await lose()
    expect(connect([]).commands).toHaveLength(1)
  })

  it('is not sent again when the row of the device cannot be read', async () => {
    connect()
    await drive('switch-relay', 'switch', null).setState({ on: true })
    await lose()
    expect(connect([]).commands).toEqual([])
    expect(logs.find((l) => l.message === GIVEN_UP)?.extras).toMatchObject({
      meta: { reason: 'way-in-not-known' },
    })
  })

  it('warns when the dead link is noticed after the window', async () => {
    connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    after(15_001)
    await lose()
    const line = logs.find((l) => l.message === GIVEN_UP)
    expect(line?.level).toBe('warn')
    expect(line?.extras).toMatchObject({
      tags: { deviceId: 7 },
      meta: { reason: 'link-loss-noticed-too-late' },
    })
    expect(connect([]).commands).toEqual([])
  })

  it('is given up when the board no longer lists the entity', async () => {
    connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    await lose()
    const changed = new FakeLink(BOARD.filter((e) => e.id !== 'switch-relay'))
    espLinkHub.attach(BROKER, changed)
    expect(changed.commands).toEqual([])
  })

  it('is logged as lost when the resend is lost too, and never sent a third time', async () => {
    connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    await lose()
    const second = connect([])
    // The first state of a new session says what the board had, not that it heard the resend.
    second.push({ type: 'switch', id: 'switch-relay' })
    await lose()
    const third = connect([])

    expect(third.commands).toEqual([])
    const line = logs.find((l) => l.message === GIVEN_UP)
    expect(line?.extras).toMatchObject({ meta: { reason: 'lost-again' } })
  })

  it('is not logged as lost once the board reports the target of the resend', async () => {
    connect()
    await drive('switch-relay', 'switch').setState({ on: true })
    await lose()
    connect([]).push({ type: 'switch', id: 'switch-relay', state: true })
    await lose()
    expect(messages('warn')).not.toContain(GIVEN_UP)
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
    const second = new FakeLink(BOARD)
    const { registry, reconnect } = await board(first, second)
    await drive('cover-shutter', 'cover').close()
    await flush()
    first.drop(null)
    await reconnect()

    expect(second.commands).toEqual([{ type: 'cover', id: 'cover-shutter', position: 0 }])
    await registry.shutdown()
  })

  it.each([
    ['the board is removed', (r: EspBrokerRegistry) => r.removeEntry(BROKER)],
    ['the addon stops', (r: EspBrokerRegistry) => r.shutdown()],
  ])('forgets it when %s', async (_name, stop) => {
    const { registry } = await board(new FakeLink(BOARD, BEFORE))
    await drive('switch-relay', 'switch').setState({ on: true })
    await stop(registry)
    expect(connect([]).commands).toEqual([])
  })
})
