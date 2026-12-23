import { describe, expect, it, vi } from 'vitest'
import {
  type PersistedRowRead,
  type RestoreLogger,
  restoreFromPersistedRows,
} from '../../moleculer/persisted-device-rows.js'

/**
 * One failed config read costs one row, and a failed list is retried, not
 * given up on (planning#1508): the shared reader behind both boot restores.
 */

interface Saved {
  readonly id: number
  readonly config: Record<string, unknown>
  readonly configUnread?: true
}

function row(id: number): Record<string, unknown> {
  return { id, stableId: `dev-${id}`, type: 'camera', name: `d${id}`, parentDeviceId: null }
}

function logger() {
  const lines: Array<{ level: string; message: string; tags: unknown }> = []
  const make =
    (level: string) =>
    (message: string, ctx?: { tags?: unknown }): void => {
      lines.push({ level, message, tags: ctx?.tags })
    }
  const log: RestoreLogger = { info: make('info'), warn: make('warn'), error: make('error') }
  return { log, lines }
}

function toSaved(read: PersistedRowRead): Saved {
  return read.unread
    ? { id: read.row.id, config: {}, configUnread: true }
    : { id: read.row.id, config: read.config }
}

describe('restoreFromPersistedRows', () => {
  it('a config read that keeps failing costs only its own row', async () => {
    const delivered: Saved[][] = []
    const reads = new Map<number, number>()
    const sleeps: number[] = []
    const { log } = logger()
    await restoreFromPersistedRows<Saved>({
      addonId: 'provider-x',
      logger: log,
      listRows: async () => [row(1), row(2), row(3)],
      loadConfig: async (id) => {
        reads.set(id, (reads.get(id) ?? 0) + 1)
        if (id === 2) throw new Error('UDS request timed out')
        return { host: `h${id}` }
      },
      acceptsUnreadRows: true,
      toSaved,
      deliver: async (saved) => {
        delivered.push([...saved])
      },
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    })

    expect(delivered).toEqual([
      [
        { id: 1, config: { host: 'h1' } },
        { id: 2, config: {}, configUnread: true },
        { id: 3, config: { host: 'h3' } },
      ],
    ])
    // Only the failed row is read again — after 1, 2 and 5 s.
    expect([reads.get(1), reads.get(2), reads.get(3)]).toEqual([1, 4, 1])
    expect(sleeps).toEqual([1_000, 2_000, 5_000])
  })

  it('stops retrying inline once the budget is spent: a read that held the boot for its timeout is not repeated', async () => {
    const reads = new Map<number, number>()
    let clock = 0
    const { log } = logger()
    await restoreFromPersistedRows<Saved>({
      addonId: 'provider-x',
      logger: log,
      listRows: async () => [row(1)],
      loadConfig: async (id) => {
        reads.set(id, (reads.get(id) ?? 0) + 1)
        clock += 60_000
        throw new Error('UDS request timed out after 60000ms')
      },
      acceptsUnreadRows: true,
      toSaved,
      deliver: async () => {},
      sleep: async () => {},
      now: () => clock,
    })
    expect(reads.get(1)).toBe(1)
  })

  it('an answer of null is unread, and a row that answers on a retry carries no marker', async () => {
    const delivered: Saved[][] = []
    let readsOfOne = 0
    const { log } = logger()
    await restoreFromPersistedRows<Saved>({
      addonId: 'provider-x',
      logger: log,
      listRows: async () => [row(1), row(2)],
      loadConfig: async (id) => {
        if (id === 2) return null
        readsOfOne += 1
        if (readsOfOne === 1) throw new Error('boom')
        return { host: 'late' }
      },
      acceptsUnreadRows: true,
      toSaved,
      deliver: async (saved) => {
        delivered.push([...saved])
      },
      sleep: async () => {},
    })

    expect(delivered[0]).toEqual([
      { id: 1, config: { host: 'late' } },
      { id: 2, config: {}, configUnread: true },
    ])
  })

  it('an addon that predates the marker is never handed an unread row, and the omission is logged with the device', async () => {
    const delivered: Saved[][] = []
    const { log, lines } = logger()
    await restoreFromPersistedRows<Saved>({
      addonId: 'provider-old',
      logger: log,
      listRows: async () => [row(1), row(2)],
      loadConfig: async (id) => {
        if (id === 2) throw new Error('boom')
        return { host: 'h' }
      },
      acceptsUnreadRows: false,
      toSaved,
      deliver: async (saved) => {
        delivered.push([...saved])
      },
      sleep: async () => {},
    })

    expect(delivered).toEqual([[{ id: 1, config: { host: 'h' } }]])
    expect(
      lines.some((l) => l.level === 'warn' && JSON.stringify(l.tags).includes('"deviceId":2')),
    ).toBe(true)
  })

  it('a list that fails is retried inline, and a later answer restores', async () => {
    const delivered: Saved[][] = []
    const list = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue([row(1)])
    const { log } = logger()
    await restoreFromPersistedRows<Saved>({
      addonId: 'provider-x',
      logger: log,
      listRows: list,
      loadConfig: async () => ({ host: 'h' }),
      acceptsUnreadRows: true,
      toSaved,
      deliver: async (saved) => {
        delivered.push([...saved])
      },
      sleep: async () => {},
    })

    expect(list).toHaveBeenCalledTimes(3)
    expect(delivered).toEqual([[{ id: 1, config: { host: 'h' } }]])
  })

  it('a list that stays unreachable returns after the fast stage, retries at 10/30/90 s behind the caller, then errors naming the addon', async () => {
    const sleeps: number[] = []
    let releaseSlow: () => void = () => {}
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve
    })
    const list = vi.fn<() => Promise<unknown>>().mockRejectedValue(new Error('timeout'))
    const { log, lines } = logger()
    const done = new Promise<void>((resolve) => {
      const original = log.error.bind(log)
      log.error = (message, ctx) => {
        original(message, ctx)
        resolve()
      }
    })
    await restoreFromPersistedRows<Saved>({
      addonId: 'provider-x',
      logger: log,
      listRows: list,
      loadConfig: async () => ({}),
      acceptsUnreadRows: true,
      toSaved,
      deliver: async () => {},
      sleep: async (ms) => {
        sleeps.push(ms)
        if (ms >= 10_000) await slowGate
      },
    })
    // The caller was released after the fast stage (4 lists: first + 3 retries).
    expect(list).toHaveBeenCalledTimes(4)

    releaseSlow()
    await done
    expect(sleeps).toEqual([1_000, 2_000, 5_000, 10_000, 30_000, 90_000])
    expect(list).toHaveBeenCalledTimes(7)
    const error = lines.find((l) => l.level === 'error')
    expect(JSON.stringify(error?.tags)).toContain('provider-x')
  })

  it('a list that answers only in the background restores then', async () => {
    const delivered: Saved[][] = []
    const list = vi.fn<() => Promise<unknown>>()
    for (let i = 0; i < 4; i += 1) list.mockRejectedValueOnce(new Error('timeout'))
    list.mockResolvedValue([row(1)])
    const { log, lines } = logger()
    const done = new Promise<void>((resolve) => {
      const original = log.info.bind(log)
      log.info = (message, ctx) => {
        original(message, ctx)
        resolve()
      }
    })
    await restoreFromPersistedRows<Saved>({
      addonId: 'provider-x',
      logger: log,
      listRows: list,
      loadConfig: async () => ({ host: 'h' }),
      acceptsUnreadRows: true,
      toSaved,
      deliver: async (saved) => {
        delivered.push([...saved])
      },
      sleep: async () => {},
    })
    expect(delivered).toEqual([])
    await done
    expect(delivered).toEqual([[{ id: 1, config: { host: 'h' } }]])
    expect(lines.some((l) => l.level === 'error')).toBe(false)
  })
})
