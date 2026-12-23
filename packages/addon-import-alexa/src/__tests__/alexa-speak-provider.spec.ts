import type { IScopedLogger, Notification, Target } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  ALEXA_SPEAK_ADDON_ID,
  ALEXA_SPEAK_KIND,
  SPEAK_COLLAPSE_MS,
  SPEAK_MIN_GAP_MS,
  SPEAK_UNKNOWN_HOLD_MS,
} from '../speak/constants.js'
import {
  alexaTargetKind,
  createAlexaNotificationProvider,
  type AlexaSpeakPorts,
  type SpeakBrokerView,
  type SpeakCommand,
} from '../speak/provider.js'
import {
  type EchoDevice,
  SpeakNotSentError,
  SpeakOutcomeUnknownError,
} from '../speak/worker-protocol.js'

const echo = (patch: Partial<EchoDevice> = {}): EchoDevice => ({
  id: 'echo-1',
  name: 'Kitchen',
  family: 'ECHO',
  online: true,
  kind: 'device',
  dnd: false,
  deviceType: 'T',
  ...patch,
})

function logger(): IScopedLogger {
  const value: IScopedLogger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
    child() {
      return value
    },
    withTags() {
      return value
    },
  }
  return value
}

function target(config: Record<string, unknown> = {}): Target {
  return {
    id: 't1',
    name: 'Kitchen',
    kind: ALEXA_SPEAK_KIND,
    addonId: ALEXA_SPEAK_ADDON_ID,
    enabled: true,
    config: { echoId: 'echo-1', ...config },
  }
}

// The kind declares a title only (D1030): the spoken sentence is the title,
// and a body beside it is never joined to it.
const note = (title: string): Notification => ({
  title,
  body: 'never spoken',
  format: 'text',
  priority: 3,
  deviceId: 7,
})

const broker = (
  id: string,
  name: string,
  devices: readonly EchoDevice[],
  ready = true,
): SpeakBrokerView => ({ id, name, ready, devices })

function ports(): AlexaSpeakPorts {
  return {
    brokers: () => [],
    now: () => 0,
    logger: logger(),
    loadTargets: async () => [],
    speak: async () => [],
  }
}

describe('alexa notification provider', () => {
  it('speaks plain text, collapses a repeat, and returns failure when the worker throws', async () => {
    const spoken: SpeakCommand[] = []
    let now = 10_000
    let devices = [echo()]
    const provider = createAlexaNotificationProvider({
      brokers: () => [broker('b1', 'Home', devices)],
      now: () => now,
      logger: logger(),
      loadTargets: async () => [target()],
      speak: async (command) => {
        spoken.push(command)
        if (command.text.includes('down')) throw new Error('session down')
        return [{ targetId: command.targets[0] ?? '', ok: true }]
      },
    })
    const first = await provider.send({
      targetId: 't1',
      notification: note('**Person** at the door'),
    })
    expect(first.success).toBe(true)
    expect(spoken[0]?.text).toBe('Person at the door')
    expect(spoken[0]?.text).not.toContain('*')
    now += 1_000
    const collapsed = await provider.send({
      targetId: 't1',
      notification: note('**Person** at the door'),
    })
    expect(collapsed.success).toBe(true)
    expect(spoken).toHaveLength(1)
    expect(provider.deliveries.map((row) => row.outcome)).toContain('collapsed')
    now += SPEAK_MIN_GAP_MS
    const failed = await provider.send({
      targetId: 't1',
      notification: note('session down please'),
    })
    expect(failed.success).toBe(false)
    expect(failed.error).toBe('session down')
    devices = [echo({ dnd: true })]
    now += SPEAK_MIN_GAP_MS
    const quiet = await provider.send({
      targetId: 't1',
      notification: note('after hours'),
    })
    expect(quiet.success).toBe(true)
    expect(provider.deliveries.at(-1)?.outcome).toBe('dnd')
    expect(spoken.some((command) => command.text === 'after hours')).toBe(false)
  })

  it('lists discovered Echo devices as targets, per account', async () => {
    const provider = createAlexaNotificationProvider({
      ...ports(),
      brokers: () => [
        broker('b1', 'Home', [
          echo(),
          echo({ id: 'grp', name: 'Downstairs', kind: 'group', family: 'WHA' }),
        ]),
      ],
    })
    const found = await provider.discoverTargets({ kind: ALEXA_SPEAK_KIND })
    expect(found.map((row) => row.suggestedName)).toEqual(['Kitchen', 'Downstairs'])
    expect(found.every((row) => row.config['brokerId'] === 'b1')).toBe(true)
  })

  it('discovery names, per broker, why an account lists no Echo', async () => {
    const warnings: Array<{ message: string; tags: unknown }> = []
    const spy = logger()
    spy.warn = (message, arg) => warnings.push({ message, tags: arg?.tags })
    const provider = createAlexaNotificationProvider({
      ...ports(),
      logger: spy,
      brokers: () => [
        broker('alexa_002', 'Office', [], false),
        broker('alexa_001', 'Home', [echo()]),
      ],
    })
    const found = await provider.discoverTargets({ kind: ALEXA_SPEAK_KIND })
    expect(found).toHaveLength(1)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('not signed in')
    expect(warnings[0]?.tags).toEqual({ brokerId: 'alexa_002' })
  })

  it('discovery skips an Echo that already has a target', async () => {
    const provider = createAlexaNotificationProvider({
      ...ports(),
      brokers: () => [broker('b1', 'Home', [echo(), echo({ id: 'echo-2', name: 'Hall' })])],
      loadTargets: async () => [target({ brokerId: 'b1', echoId: 'echo-1' })],
    })
    const found = await provider.discoverTargets({ kind: ALEXA_SPEAK_KIND })
    expect(found.map((row) => row.config['echoId'])).toEqual(['echo-2'])
  })

  it('discovery keeps the same serial on another account', async () => {
    const provider = createAlexaNotificationProvider({
      ...ports(),
      brokers: () => [broker('b1', 'Home', [echo()]), broker('b2', 'Office', [echo()])],
      loadTargets: async () => [target({ brokerId: 'b1', echoId: 'echo-1' })],
    })
    const found = await provider.discoverTargets({ kind: ALEXA_SPEAK_KIND })
    expect(found.map((row) => row.config['brokerId'])).toEqual(['b2'])
  })

  it('probes the account the config names', async () => {
    const provider = createAlexaNotificationProvider({
      ...ports(),
      brokers: () => [broker('b1', 'Home', [], true), broker('b2', 'Office', [], false)],
    })
    const ready = await provider.probeTargetConfig({
      kind: ALEXA_SPEAK_KIND,
      config: { brokerId: 'b1' },
    })
    const waiting = await provider.probeTargetConfig({
      kind: ALEXA_SPEAK_KIND,
      config: { brokerId: 'b2' },
    })
    expect(ready.ok).toBe(true)
    expect(waiting.ok).toBe(false)
  })
})

describe('Alexa quiet vs announce is decided per notification', () => {
  function speakingProvider(
    config: Record<string, unknown>,
    warnings: { message: string; tags: unknown }[] = [],
    deviceOver: Partial<EchoDevice> = {},
  ): {
    spoken: SpeakCommand[]
    provider: ReturnType<typeof createAlexaNotificationProvider>
  } {
    const spoken: SpeakCommand[] = []
    let now = 10_000
    const log = logger()
    log.warn = (message, options) => {
      warnings.push({ message, tags: options?.tags })
    }
    const provider = createAlexaNotificationProvider({
      brokers: () => [broker('b1', 'Home', [echo(deviceOver)])],
      now: () => {
        now += SPEAK_MIN_GAP_MS
        return now
      },
      logger: log,
      loadTargets: async () => [target(config)],
      speak: async (command) => {
        spoken.push(command)
        return [{ targetId: command.targets[0] ?? '', ok: true }]
      },
    })
    return { spoken, provider }
  }

  it('declares no delivery parameter, no volume and no mode, and two levels: normal and high', () => {
    const kind = alexaTargetKind()
    expect(kind.deliveryParams ?? []).toEqual([])
    expect(kind.caps.levels.map((level) => level.id)).toEqual(['normal', 'high'])
    const keys = kind.configSchema.sections.flatMap((section) => section.fields.map((f) => f.key))
    expect(keys).not.toContain('mode')
    expect(keys).not.toContain('volume')
  })

  it('the lowest priority is quiet, any other announces', async () => {
    const { spoken, provider } = speakingProvider({})
    await provider.send({
      targetId: 't1',
      notification: { ...note('b'), priority: 1 },
    })
    await provider.send({ targetId: 't1', notification: note('c') })
    await provider.send({
      targetId: 't1',
      notification: { ...note('d'), priority: 5 },
    })
    expect(spoken.map((c) => c.mode)).toEqual(['speak', 'announce', 'announce'])
  })

  it('normal follows Do Not Disturb, high overrides it (#487)', async () => {
    const { spoken, provider } = speakingProvider({}, [], { dnd: true })
    await provider.send({
      targetId: 't1',
      notification: { ...note('normal one'), priority: 3 },
    })
    expect(spoken).toHaveLength(0)
    await provider.send({
      targetId: 't1',
      notification: { ...note('high one'), priority: 5 },
    })
    expect(spoken.map((c) => c.text)).toEqual(['high one'])
  })

  it('a stored respectDnd off no longer lets a normal notification through: the priority decides', async () => {
    const { spoken, provider } = speakingProvider({ respectDnd: false }, [], {
      dnd: true,
    })
    await provider.send({ targetId: 't1', notification: note('quiet') })
    expect(spoken).toHaveLength(0)
    await provider.send({
      targetId: 't1',
      notification: { ...note('loud'), priority: 5 },
    })
    expect(spoken.map((c) => c.text)).toEqual(['loud'])
  })

  it('the form has no Do Not Disturb switch, and adding ticks several Echoes at once', () => {
    const fields = alexaTargetKind().configSchema.sections.flatMap((section) => section.fields)
    expect(fields.map((f) => f.key)).not.toContain('respectDnd')
    const echo = fields.find((f) => f.key === 'echoId')
    expect(echo?.type === 'select' ? echo.discoverOptions?.pickManyOnCreate : undefined).toBe(true)
  })

  it('never sets a volume: the Echo speaks at its current one, whatever the config or the rule says', async () => {
    const { spoken, provider } = speakingProvider({ volume: 5 })
    await provider.send({
      targetId: 't1',
      notification: { ...note('a'), delivery: { volume: 85 } },
    })
    expect(spoken).toHaveLength(1)
    expect(spoken[0]).not.toHaveProperty('volume')
  })
})

describe('the Alexa target kind', () => {
  const fieldsOf = () =>
    alexaTargetKind().configSchema.sections.flatMap((section) => section.fields)

  it('carries the official brand icon', async () => {
    const [kind] = await createAlexaNotificationProvider(ports()).listTargetKinds({})
    expect(kind?.iconUrl).toBe('/addon/import-alexa/icons/alexa-echo')
    expect(kind?.iconMediaType).toBe('image/svg+xml')
  })

  it('picks the Amazon account with an instance-select over the alexa broker kind', () => {
    const account = fieldsOf().find((field) => 'key' in field && field.key === 'brokerId')
    expect(account).toMatchObject({
      type: 'instance-select',
      functionCap: 'broker',
      kind: 'alexa',
    })
  })

  it('loads the Echoes from the chosen account instead of a baked-in list', () => {
    const echoes = fieldsOf().filter((field) => 'key' in field && field.key === 'echoId')
    expect(echoes).toHaveLength(1)
    expect(echoes[0]).toMatchObject({
      type: 'select',
      discoverOptions: { kind: ALEXA_SPEAK_KIND, dependsOn: ['brokerId'] },
    })
  })

  it('answers the Echoes of the account the form names, with room and family, taken or not', async () => {
    const provider = createAlexaNotificationProvider({
      ...ports(),
      brokers: () => [
        broker('b1', 'Home', [
          echo({ room: 'Living room' }),
          echo({ id: 'grp', name: 'Downstairs', kind: 'group', family: 'WHA' }),
        ]),
        broker('b2', 'Office', [echo({ id: 'office-echo', name: 'Office echo' })]),
      ],
      loadTargets: async () => [target({ brokerId: 'b1', echoId: 'echo-1' })],
    })
    const found = await provider.discoverTargets({
      kind: ALEXA_SPEAK_KIND,
      config: { brokerId: 'b1' },
    })
    expect(found.map((row) => [row.config['echoId'], row.suggestedName])).toEqual([
      ['echo-1', 'Kitchen'],
      ['grp', 'Downstairs'],
    ])
  })

  it('speaks through the account the target names, not another', async () => {
    const spoken: SpeakCommand[] = []
    const provider = createAlexaNotificationProvider({
      ...ports(),
      brokers: () => [
        broker('b1', 'Home', [echo()]),
        broker('b2', 'Office', [echo({ id: 'echo-9' })]),
      ],
      loadTargets: async () => [target({ brokerId: 'b2', echoId: 'echo-9' })],
      speak: async (command) => {
        spoken.push(command)
        return [{ targetId: command.targets[0] ?? '', ok: true }]
      },
    })
    const sent = await provider.send({
      targetId: 't1',
      notification: note('hello'),
    })
    expect(sent.success).toBe(true)
    expect(spoken[0]?.brokerId).toBe('b2')
  })

  it('refuses to guess when a target names no account and there are several', async () => {
    const provider = createAlexaNotificationProvider({
      ...ports(),
      brokers: () => [broker('b1', 'Home', []), broker('b2', 'Office', [])],
      loadTargets: async () => [target({ echoId: 'unknown' })],
    })
    const sent = await provider.send({
      targetId: 't1',
      notification: note('hello'),
    })
    expect(sent.success).toBe(false)
    expect(sent.error).toBe('target has no Amazon account')
  })
})

describe('a speak that is cut or expired (planning#1495)', () => {
  function rig(answer: (command: SpeakCommand) => Promise<never>) {
    const spoken: SpeakCommand[] = []
    let now = 10_000
    const provider = createAlexaNotificationProvider({
      brokers: () => [broker('b1', 'Home', [echo()])],
      now: () => now,
      logger: logger(),
      loadTargets: async () => [target()],
      speak: async (command) => {
        spoken.push(command)
        return answer(command)
      },
    })
    return { provider, spoken, advance: (ms: number) => void (now += ms) }
  }

  it('passes the notification device to the call so its log lines carry it', async () => {
    const { provider, spoken } = rig(async () => [] as never)
    await provider.send({ targetId: 't1', notification: note('door') })
    expect(spoken[0]?.deviceId).toBe(7)
  })

  it('an outcome-unknown call is a distinct answer, and the same text is not said again for the hold, retry or not', async () => {
    let calls = 0
    const { provider, advance } = rig(async () => {
      calls += 1
      throw new SpeakOutcomeUnknownError('outcome unknown: no answer from Amazon within 45000 ms')
    })
    const first = await provider.send({ targetId: 't1', notification: note('door') })
    expect(first.success).toBe(false)
    expect(first.error).toContain('outcome unknown')
    expect(provider.deliveries.at(-1)?.outcome).toBe('unknown')
    // The outbox retry long after the collapse window: still not said again.
    advance(SPEAK_COLLAPSE_MS + 60_000)
    const retry = await provider.send({ targetId: 't1', notification: note('door') })
    expect(calls).toBe(1)
    expect(retry.success).toBe(true)
    expect(provider.deliveries.at(-1)?.outcome).toBe('held')
    // Past the hold, the same text is allowed again.
    advance(SPEAK_UNKNOWN_HOLD_MS)
    await provider.send({ targetId: 't1', notification: note('door') })
    expect(calls).toBe(2)
  })

  it('an unknown outcome reported in the worker answer is treated the same', async () => {
    let calls = 0
    const { provider, advance } = rig(async () => {
      calls += 1
      return [
        { targetId: 'echo-1', ok: false, unknown: true, error: 'outcome unknown: cut' },
      ] as never
    })
    const first = await provider.send({ targetId: 't1', notification: note('door') })
    expect(first.error).toBe('outcome unknown: cut')
    advance(SPEAK_COLLAPSE_MS + 1)
    await provider.send({ targetId: 't1', notification: note('door') })
    expect(calls).toBe(1)
  })

  it('a request that expired queued is not sent and a retry within the collapse window may still speak it', async () => {
    let calls = 0
    const { provider, advance } = rig(async () => {
      calls += 1
      if (calls === 1) throw new SpeakNotSentError('not sent: still queued after 45000 ms')
      return [{ targetId: 'echo-1', ok: true }] as never
    })
    const first = await provider.send({ targetId: 't1', notification: note('door') })
    expect(first.success).toBe(false)
    expect(provider.deliveries.at(-1)?.outcome).toBe('not-sent')
    advance(SPEAK_MIN_GAP_MS)
    const retry = await provider.send({ targetId: 't1', notification: note('door') })
    expect(retry.success).toBe(true)
    expect(calls).toBe(2)
  })
})

describe('holds and definite failures (planning#1495)', () => {
  function rig(answer: (command: SpeakCommand, call: number) => Promise<never>) {
    const spoken: SpeakCommand[] = []
    const warnings: { message: string; tags: unknown; meta: unknown }[] = []
    let now = 10_000
    const log = logger()
    log.warn = (message, options) => {
      warnings.push({ message, tags: options?.tags, meta: options?.meta })
    }
    const provider = createAlexaNotificationProvider({
      brokers: () => [broker('b1', 'Home', [echo()])],
      now: () => now,
      logger: log,
      loadTargets: async () => [target()],
      speak: async (command) => {
        spoken.push(command)
        return answer(command, spoken.length)
      },
    })
    return { provider, spoken, warnings, advance: (ms: number) => void (now += ms) }
  }

  it('the hold of an unknown text survives another text being admitted', async () => {
    const { provider, spoken, advance } = rig(async (command) => {
      if (command.text.includes('door')) throw new SpeakOutcomeUnknownError('outcome unknown: cut')
      return [{ targetId: 'echo-1', ok: true }] as never
    })
    await provider.send({ targetId: 't1', notification: note('door') })
    advance(SPEAK_MIN_GAP_MS)
    const other = await provider.send({ targetId: 't1', notification: note('garage') })
    expect(other.success).toBe(true)
    expect(spoken).toHaveLength(2)
    advance(SPEAK_COLLAPSE_MS + 1)
    const retry = await provider.send({ targetId: 't1', notification: note('door') })
    expect(spoken).toHaveLength(2)
    expect(retry.success).toBe(true)
  })

  it('a retry stopped by the hold is its own outcome, logged at warn with the remaining hold and the device', async () => {
    const { provider, warnings, advance } = rig(async () => {
      throw new SpeakOutcomeUnknownError('outcome unknown: cut')
    })
    await provider.send({ targetId: 't1', notification: note('door') })
    warnings.length = 0
    advance(SPEAK_COLLAPSE_MS + 60_000)
    const retry = await provider.send({ targetId: 't1', notification: note('door') })
    // success:true on purpose: an error answer would make the outbox retry and speak once the hold ends.
    expect(retry.success).toBe(true)
    expect(provider.deliveries.at(-1)?.outcome).toBe('held')
    const line = warnings.find((row) => row.message.includes('held'))
    expect(line?.tags).toEqual({ deviceId: 7 })
    expect(JSON.stringify(line?.meta)).toContain(
      String(SPEAK_UNKNOWN_HOLD_MS - SPEAK_COLLAPSE_MS - 60_000),
    )
  })

  it('a definite failure releases the dedup so the retry speaks', async () => {
    const { provider, spoken, advance } = rig(async (_command, call) =>
      call === 1
        ? ([{ targetId: 'echo-1', ok: false, error: 'amazon said no' }] as never)
        : ([{ targetId: 'echo-1', ok: true }] as never),
    )
    const first = await provider.send({ targetId: 't1', notification: note('door') })
    expect(first.success).toBe(false)
    advance(1_000)
    const retry = await provider.send({ targetId: 't1', notification: note('door') })
    expect(spoken).toHaveLength(2)
    expect(retry.success).toBe(true)
    expect(provider.deliveries.at(-1)?.outcome).not.toBe('collapsed')
  })

  it('a not-sent outcome in the worker answer releases the dedup', async () => {
    const { provider, spoken, advance } = rig(async (_command, call) =>
      call === 1
        ? ([{ targetId: 'echo-1', ok: false, notSent: true, error: 'not sent: refused' }] as never)
        : ([{ targetId: 'echo-1', ok: true }] as never),
    )
    await provider.send({ targetId: 't1', notification: note('door') })
    expect(provider.deliveries.at(-1)?.outcome).toBe('not-sent')
    advance(1_000)
    await provider.send({ targetId: 't1', notification: note('door') })
    expect(spoken).toHaveLength(2)
  })

  it('an unnamed worker error releases the dedup too', async () => {
    const { provider, spoken, advance } = rig(async (_command, call) => {
      if (call === 1) throw new Error('worker refused the request')
      return [{ targetId: 'echo-1', ok: true }] as never
    })
    await provider.send({ targetId: 't1', notification: note('door') })
    advance(1_000)
    await provider.send({ targetId: 't1', notification: note('door') })
    expect(spoken).toHaveLength(2)
  })
})
