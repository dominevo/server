import { describe, expect, it } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { EspBrokerRegistry, type EspScheduler } from '../esphome-registry.js'
import { EspLinkHub } from '../esphome-link-hub.js'
import { EspLinkError } from '../esphome-link.js'
import { reconnectDelayMs } from '../esphome-backoff.js'
import { FakeFactory, FakeLink, entity } from './fake-link.js'

const PSK = 'c2VjcmV0LWtleS1mb3ItdGVzdHMtb25seS0wMDAwMDA='

interface LogLine {
  readonly level: string
  readonly message: string
  readonly extras: unknown
}

function captureLogger(lines: LogLine[]): IScopedLogger {
  const at =
    (level: string) =>
    (message: string, extras?: unknown): void => {
      lines.push({ level, message, extras })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

interface Scheduled {
  readonly ms: number
  readonly run: () => void
  cancelled: boolean
}

function manualScheduler(): { scheduler: EspScheduler; queue: Scheduled[] } {
  const queue: Scheduled[] = []
  const scheduler: EspScheduler = (run, ms) => {
    const item: Scheduled = { ms, run, cancelled: false }
    queue.push(item)
    return () => {
      item.cancelled = true
    }
  }
  return { scheduler, queue }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

interface Learned {
  readonly brokerId: string
  readonly host: string
  readonly mdnsName: string
}

function setup(
  factory: FakeFactory,
  resolveHost?: (hostname: string) => Promise<string>,
  extra: {
    readonly deviceIdFor?: (brokerId: string) => number | undefined
  } = {},
) {
  const learned: Learned[] = []
  const lines: LogLine[] = []
  const { scheduler, queue } = manualScheduler()
  const hub = new EspLinkHub()
  const events: string[] = []
  const registry = new EspBrokerRegistry({
    factory,
    hub,
    logger: captureLogger(lines),
    schedule: scheduler,
    random: () => 0.5,
    resolveHost: resolveHost ?? (async (hostname) => hostname),
    onConnected: (id) => events.push(`up:${id}`),
    onDisconnected: (id) => events.push(`down:${id}`),
    onPermanentFailure: (id, reason) => events.push(`permanent:${id}:${reason}`),
    onAddressLearned: (brokerId, address) => learned.push({ brokerId, ...address }),
    ...(extra.deviceIdFor !== undefined ? { deviceIdFor: extra.deviceIdFor } : {}),
  })
  return { registry, hub, lines, queue, events, learned }
}

const connection = {
  host: 'board-a.local',
  port: 6053,
  noisePsk: PSK,
  password: '',
}

describe('board session', () => {
  it('connects, attaches the link and reports connected', async () => {
    const link = new FakeLink([entity({ id: 'switch-r', type: 'switch' })])
    const { registry, hub, events } = setup(new FakeFactory(link))
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    expect(registry.get(entry.id)?.status).toBe('connected')
    expect(hub.link(entry.id)).toBe(link)
    expect(events).toEqual([`up:${entry.id}`])
  })

  it('a dropped session goes offline, then reconnects on the bounded schedule', async () => {
    const first = new FakeLink([])
    const second = new FakeLink([])
    const { registry, hub, queue, events } = setup(new FakeFactory(first, second))
    const entry = await registry.createEntry('Board A', connection)
    await flush()

    first.drop(new EspLinkError('unreachable', 'heartbeat stalled'))
    await flush()
    expect(registry.get(entry.id)?.status).toBe('unreachable')
    expect(hub.link(entry.id)).toBeNull()
    expect(events).toEqual([`up:${entry.id}`, `down:${entry.id}`])

    const retry = queue.filter((q) => !q.cancelled).at(-1)
    expect(retry?.ms).toBe(reconnectDelayMs(0, 0.5))
    retry?.run()
    await flush()
    expect(registry.get(entry.id)?.status).toBe('connected')
    expect(hub.link(entry.id)).toBe(second)
  })

  it('failed attempts back off further each time and never beyond the cap', async () => {
    const refused = new EspLinkError('refused', 'connection refused')
    const { registry, queue } = setup(new FakeFactory(refused))
    await registry.createEntry('Board A', connection)
    await flush()
    const delays: number[] = []
    for (let i = 0; i < 12; i++) {
      const next = queue.filter((q) => !q.cancelled).at(-1)
      if (next === undefined) break
      delays.push(next.ms)
      next.cancelled = true
      next.run()
      await flush()
    }
    expect(delays[1]).toBeGreaterThan(delays[0] ?? 0)
    expect(Math.max(...delays)).toBeLessThanOrEqual(reconnectDelayMs(1_000, 0.5))
    expect(delays.length).toBe(12)
  })

  it('a wrong key is permanent: auth-failed, no retry is scheduled', async () => {
    const bad = new EspLinkError('encryption-key-invalid', 'the encryption key was rejected')
    const { registry, queue } = setup(new FakeFactory(bad))
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    expect(registry.get(entry.id)?.status).toBe('auth-failed')
    expect(queue.filter((q) => !q.cancelled)).toHaveLength(0)
  })

  it('a permanent failure is reported once with its reason; a transient one is not', async () => {
    const bad = new EspLinkError('encryption-key-invalid', 'rejected')
    const { registry, events } = setup(new FakeFactory(bad))
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    expect(events).toEqual([`permanent:${entry.id}:encryption-key-invalid`])

    const refused = new EspLinkError('refused', 'connection refused')
    const other = setup(new FakeFactory(refused))
    await other.registry.createEntry('Board B', connection)
    await flush()
    expect(other.events).toEqual([])
  })

  it('a session that drops with a rejected key reports it as permanent', async () => {
    const link = new FakeLink([])
    const { registry, events } = setup(new FakeFactory(link))
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    link.drop(new EspLinkError('encryption-key-invalid', 'rejected'))
    await flush()
    expect(events).toContain(`permanent:${entry.id}:encryption-key-invalid`)
  })

  it('changing the connection after a permanent failure tries again', async () => {
    const bad = new EspLinkError('encryption-key-invalid', 'rejected')
    const good = new FakeLink([])
    const factory = new FakeFactory(bad, good)
    const { registry } = setup(factory)
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    await registry.updateEntry(entry.id, {
      ...connection,
      noisePsk: 'bmV3LWtleQ==',
    })
    await flush()
    expect(registry.get(entry.id)?.status).toBe('connected')
    expect(factory.opened.at(-1)?.noisePsk).toBe('bmV3LWtleQ==')
  })

  it('removing a board closes its session and cancels the retry', async () => {
    const link = new FakeLink([])
    const { registry, hub, queue } = setup(new FakeFactory(link))
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    await registry.removeEntry(entry.id)
    expect(link.closed).toBe(true)
    expect(hub.link(entry.id)).toBeNull()
    expect(registry.get(entry.id)).toBeNull()
    expect(queue.filter((q) => !q.cancelled)).toHaveLength(0)
  })
})

describe('the encryption key stays secret', () => {
  it('never reaches a log line, the broker info or the reported error', async () => {
    const leaky = new EspLinkError('error', `handshake failed with key ${PSK} on board-a.local`)
    const { registry, lines } = setup(new FakeFactory(leaky))
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    const info = registry.get(entry.id)
    const everything = JSON.stringify({ lines, info, list: registry.list() })
    expect(everything).not.toContain(PSK)
    expect(info?.error).toContain('board-a.local')
  })

  it('a log line about a board names it by brokerId, not by connection object', async () => {
    const { registry, lines } = setup(new FakeFactory(new EspLinkError('timeout', 'timed out')))
    await registry.createEntry('Board A', connection)
    await flush()
    expect(lines.length).toBeGreaterThan(0)
    expect(JSON.stringify(lines)).not.toContain('noisePsk')
  })
})

describe('a .local host name', () => {
  it('reaches the factory as the address mDNS answered; a reconnect dials the learned address', async () => {
    const answers = ['192.0.2.31', '192.0.2.32']
    const asked: string[] = []
    const first = new FakeLink([])
    const factory = new FakeFactory(first, new FakeLink([]))
    const { registry, queue, lines } = setup(factory, async (hostname) => {
      asked.push(hostname)
      return answers[asked.length - 1] ?? ''
    })
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    expect(factory.opened.map((c) => c.host)).toEqual(['192.0.2.31'])
    expect(lines.some((l) => l.message.includes('mDNS'))).toBe(true)

    first.drop(new EspLinkError('unreachable', 'heartbeat stalled'))
    await flush()
    queue
      .filter((q) => !q.cancelled)
      .at(-1)
      ?.run()
    await flush()
    expect(asked).toEqual(['board-a.local'])
    expect(factory.opened.map((c) => c.host)).toEqual(['192.0.2.31', '192.0.2.31'])
    expect(registry.get(entry.id)?.status).toBe('connected')
  })

  it('a failed resolution is unreachable and names the hostname, with no connect attempt', async () => {
    const factory = new FakeFactory(new FakeLink([]))
    const { registry } = setup(factory, async (hostname) => {
      throw new Error(`mDNS could not resolve '${hostname}': no answer`)
    })
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    const row = registry.get(entry.id)
    expect(row?.status).toBe('unreachable')
    expect(row?.error).toContain('board-a.local')
    expect(factory.opened).toEqual([])
  })

  it('an IP literal is never resolved', async () => {
    const factory = new FakeFactory(new FakeLink([]))
    const { registry } = setup(factory, async () => {
      throw new Error('must not be called')
    })
    await registry.createEntry('Board A', { ...connection, host: '192.0.2.9' })
    await flush()
    expect(factory.opened.map((c) => c.host)).toEqual(['192.0.2.9'])
  })
})

describe('the IP is dialled first, the mDNS name is the fallback', () => {
  const byIp = { ...connection, host: '192.0.2.9', mdnsName: 'board-a.local' }

  it('a reachable IP never asks mDNS', async () => {
    const factory = new FakeFactory(new FakeLink([]))
    const asked: string[] = []
    const { registry, learned } = setup(factory, async (hostname) => {
      asked.push(hostname)
      return '192.0.2.99'
    })
    await registry.createEntry('Board A', byIp)
    await flush()
    expect(asked).toEqual([])
    expect(factory.opened.map((c) => c.host)).toEqual(['192.0.2.9'])
    expect(learned).toEqual([])
  })

  it('an unreachable IP falls back to the name and learns the address it answers on', async () => {
    const factory = new FakeFactory(
      new EspLinkError('timeout', 'connect timed out'),
      new FakeLink([]),
    )
    const { registry, learned } = setup(factory, async () => '192.0.2.77')
    const entry = await registry.createEntry('Board A', byIp)
    await flush()
    expect(factory.opened.map((c) => c.host)).toEqual(['192.0.2.9', '192.0.2.77'])
    expect(registry.get(entry.id)?.status).toBe('connected')
    expect(learned).toEqual([{ brokerId: entry.id, host: '192.0.2.77', mdnsName: 'board-a.local' }])
    expect(registry.getConnection(entry.id)?.host).toBe('192.0.2.77')
  })

  it('a wrong key stays permanent, with its own reason, when the name does not answer', async () => {
    const factory = new FakeFactory(new EspLinkError('encryption-key-invalid', 'rejected'))
    const { registry, events } = setup(factory, async () => {
      throw new Error('no answer')
    })
    const entry = await registry.createEntry('Board A', byIp)
    await flush()
    expect(registry.get(entry.id)?.status).toBe('auth-failed')
    expect(events).toEqual([`permanent:${entry.id}:encryption-key-invalid`])
  })

  it('an IP now held by another encrypted board: the name finds the right one, no key rotation', async () => {
    const factory = new FakeFactory(
      new EspLinkError('encryption-key-invalid', 'rejected'),
      new FakeLink([]),
    )
    const { registry, learned, events } = setup(factory, async () => '192.0.2.77')
    const entry = await registry.createEntry('Board A', byIp)
    await flush()
    expect(factory.opened.map((c) => c.host)).toEqual(['192.0.2.9', '192.0.2.77'])
    expect(registry.get(entry.id)?.status).toBe('connected')
    expect(learned).toEqual([{ brokerId: entry.id, host: '192.0.2.77', mdnsName: 'board-a.local' }])
    expect(events.some((e) => e.startsWith('permanent:'))).toBe(false)
  })

  it('a key failure stays permanent when the name resolves to the same IP', async () => {
    const factory = new FakeFactory(new EspLinkError('encryption-key-invalid', 'rejected'))
    const { registry, events } = setup(factory, async () => '192.0.2.9')
    const entry = await registry.createEntry('Board A', byIp)
    await flush()
    expect(factory.opened).toHaveLength(1)
    expect(registry.get(entry.id)?.status).toBe('auth-failed')
    expect(events).toEqual([`permanent:${entry.id}:encryption-key-invalid`])
  })

  it('when both fail the reason names the IP and the name', async () => {
    const factory = new FakeFactory(new EspLinkError('timeout', 'connect timed out'))
    const { registry } = setup(factory, async (hostname) => {
      throw new Error(`mDNS could not resolve '${hostname}': no answer`)
    })
    const entry = await registry.createEntry('Board A', byIp)
    await flush()
    const error = registry.get(entry.id)?.error ?? ''
    expect(error).toContain('192.0.2.9')
    expect(error).toContain('board-a.local')
    expect(registry.get(entry.id)?.status).toBe('unreachable')
  })

  it('a .local-only entry is rewritten to IP + name once mDNS answers', async () => {
    const factory = new FakeFactory(new FakeLink([]))
    const { registry, learned, lines } = setup(factory, async () => '192.0.2.31')
    const entry = await registry.createEntry('Board A', connection)
    await flush()
    expect(learned).toEqual([{ brokerId: entry.id, host: '192.0.2.31', mdnsName: 'board-a.local' }])
    expect(registry.getConnection(entry.id)).toMatchObject({
      host: '192.0.2.31',
      mdnsName: 'board-a.local',
    })
    expect(lines.filter((l) => l.message === 'esphome: board address learned')).toHaveLength(1)
  })

  it('an IP-only entry learns the name the board reports', async () => {
    const factory = new FakeFactory(new FakeLink([]))
    const { registry, learned } = setup(factory)
    const entry = await registry.createEntry('Board A', {
      ...connection,
      host: '192.0.2.9',
    })
    await flush()
    expect(learned).toEqual([{ brokerId: entry.id, host: '192.0.2.9', mdnsName: 'board-a.local' }])
  })

  it('a reconnect on the stored IP learns nothing again', async () => {
    const first = new FakeLink([])
    const factory = new FakeFactory(first, new FakeLink([]))
    const { registry, learned, queue } = setup(factory)
    await registry.createEntry('Board A', byIp)
    await flush()
    first.drop(new EspLinkError('unreachable', 'heartbeat stalled'))
    await flush()
    queue
      .filter((q) => !q.cancelled)
      .at(-1)
      ?.run()
    await flush()
    expect(learned).toEqual([])
  })
})

describe('broker log lines carry the container device id', () => {
  it('every line is tagged once the container exists', async () => {
    const link = new FakeLink([])
    const factory = new FakeFactory(new EspLinkError('refused', 'refused'), link)
    const { registry, lines, queue } = setup(factory, undefined, {
      deviceIdFor: () => 6565,
    })
    await registry.createEntry('Board A', { ...connection, host: '192.0.2.9' })
    await flush()
    queue
      .filter((q) => !q.cancelled)
      .at(-1)
      ?.run()
    await flush()
    link.drop(new EspLinkError('unreachable', 'lost'))
    await flush()
    const messages = lines.map((l) => l.message)
    expect(messages).toEqual(
      expect.arrayContaining([
        'esphome: board connection failed',
        'esphome: board connected',
        'esphome: board connection lost',
      ]),
    )
    for (const line of lines) {
      expect(JSON.stringify(line.extras)).toContain('"tags":{"deviceId":6565}')
    }
  })
})

describe('an unreachable board is one episode in the log', () => {
  it('warns at the start, debugs the retries, says info once when it connects', async () => {
    const link = new FakeLink([])
    const unreachable = (): EspLinkError => new EspLinkError('unreachable', 'no route')
    const factory = new FakeFactory(unreachable(), unreachable(), unreachable(), link)
    const { registry, lines, queue } = setup(factory, undefined, { deviceIdFor: () => 6565 })
    await registry.createEntry('Board A', { ...connection, host: '192.0.2.9' })
    await flush()
    for (let i = 0; i < 2; i += 1) {
      queue
        .filter((q) => !q.cancelled)
        .at(-1)
        ?.run()
      await flush()
    }
    const failed = lines.filter((l) => l.message === 'esphome: board connection failed')
    expect(failed.map((l) => l.level)).toEqual(['warn'])
    expect(JSON.stringify(failed[0]?.extras)).toContain('"reason":"unreachable"')
    expect(JSON.stringify(failed[0]?.extras)).toContain('"tags":{"deviceId":6565}')
    expect(lines.filter((l) => l.level === 'debug')).toHaveLength(2)
    queue
      .filter((q) => !q.cancelled)
      .at(-1)
      ?.run()
    await flush()
    const connected = lines.filter((l) => l.message === 'esphome: board connected')
    expect(connected).toHaveLength(1)
    expect(connected[0]?.level).toBe('info')
    expect(JSON.stringify(connected[0]?.extras)).toContain('"failedAttempts":3')
  })
})

