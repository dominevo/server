import type { LogReadEntry, LogReadQuery } from '@dominevo/types'
import { OPS_LOGS_CONTEXT_RADIUS_MS, OPS_LOGS_MESSAGE_CHAR_LIMIT } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { LogHistoryPage } from '../log-history.js'
import { readOpsLogs, type OpsLogsPorts } from '../ops-logs.js'

const NOW = Date.parse('2026-10-30T12:00:00.000Z')

const line = (
  msBefore: number,
  message: string,
  over: Partial<LogReadEntry> = {},
): LogReadEntry => ({
  timestamp: NOW - msBefore,
  level: 'warn',
  message,
  tags: { deviceId: 584 },
  ...over,
})

const page = (
  entries: LogReadEntry[],
  source: string,
  over: Partial<LogHistoryPage> = {},
): LogHistoryPage => ({
  entries,
  nextBefore: null,
  nextAfter: null,
  scannedBytes: 100,
  done: true,
  source,
  ...over,
})

interface Harness {
  readonly ports: OpsLogsPorts
  readonly reads: { source: string; query: LogReadQuery }[]
  readonly failures: { part: string; error: unknown }[]
}

function harness(
  answer: (source: string, query: LogReadQuery) => LogHistoryPage | Error,
  persisted: Awaited<ReturnType<OpsLogsPorts['persistedSource']>> | Error = {
    addonId: 'winston-logging',
    retentionDays: 14,
  },
): Harness {
  const reads: Harness['reads'] = []
  const failures: Harness['failures'] = []
  const ports: OpsLogsPorts = {
    readPage: async (source, query) => {
      reads.push({ source, query })
      const out = answer(source, query)
      if (out instanceof Error) throw out
      return out
    },
    persistedSource: async () => {
      if (persisted instanceof Error) throw persisted
      return persisted
    },
    ringOldestMs: () => NOW - 90_000,
    logFailure: (part, error) => failures.push({ part, error }),
  }
  return { ports, reads, failures }
}

describe('readOpsLogs tiers', () => {
  it('answers from the ring when it reaches back to the window start, and never asks the persisted tier', async () => {
    const persistedSource = vi.fn()
    const h = harness((source) => page([line(60_000, 'a'), line(1_000, 'a')], source))
    const out = await readOpsLogs(
      { ...h.ports, persistedSource },
      { deviceId: 584, windowMinutes: 1 },
      NOW,
    )
    expect(out.tier).toBe('ring')
    expect(out.tiersTried).toEqual(['ring'])
    expect(out.groups?.[0]).toMatchObject({ count: 2, deviceId: '584' })
    expect(h.reads[0]?.query).toMatchObject({ deviceId: 584, limit: 500 })
    expect(h.reads[0]?.query.budgetMs).toBeGreaterThan(0)
    expect(persistedSource).not.toHaveBeenCalled()
    expect(out.reach.ringOldestAt).toBe(new Date(NOW - 90_000).toISOString())
  })

  it('falls through to the persisted tier when the ring is too short, and says which answered and how far it reaches', async () => {
    const h = harness((source) =>
      source === 'ring'
        ? page([line(1_000, 'recent')], 'ring')
        : page([line(3_600_000, 'old'), line(1_000, 'recent')], source),
    )
    const out = await readOpsLogs(h.ports, { windowMinutes: 120 }, NOW)
    expect(out.tier).toBe('persisted:winston-logging')
    expect(out.tiersTried).toEqual(['ring', 'persisted:winston-logging'])
    expect(out.groups).toHaveLength(2)
    expect(out.reach.persistedRetentionDays).toBe(14)
    expect(out.scannedBytes).toBe(200)
  })

  it('keeps the ring answer and names the persisted failure by a fixed code, never the raw text', async () => {
    const h = harness((source) =>
      source === 'ring'
        ? page([line(1_000, 'recent')], 'ring')
        : new Error('ETIMEDOUT reading /data/logs/hub-2026-10-29.log on 10.0.0.9'),
    )
    const out = await readOpsLogs(h.ports, { windowMinutes: 120 }, NOW)
    expect(out.tier).toBe('ring')
    expect(out.unavailable).toEqual({ persisted: 'timeout' })
    expect(JSON.stringify(out)).not.toContain('10.0.0.9')
    expect(JSON.stringify(out)).not.toContain('/data/logs')
    expect(h.failures).toHaveLength(1)
    expect(String(h.failures[0]?.error)).toContain('10.0.0.9')
  })

  it('is partial when the ring does not reach the window start and the persisted read failed', async () => {
    const h = harness((source) =>
      source === 'ring' ? page([line(1_000, 'recent')], 'ring') : new Error('boom'),
    )
    const out = await readOpsLogs(h.ports, { windowMinutes: 120 }, NOW)
    expect(out.tier).toBe('ring')
    expect(out.partial).toBe(true)
  })

  it('is partial when the ring is short and there is no readable persisted destination', async () => {
    const h = harness((source) => page([line(1_000, 'recent')], source), null)
    expect((await readOpsLogs(h.ports, { windowMinutes: 120 }, NOW)).partial).toBe(true)
  })

  it('is not partial when the ring reaches the window start', async () => {
    const h = harness((source) => page([line(60_000, 'a'), line(1_000, 'a')], source))
    expect((await readOpsLogs(h.ports, { windowMinutes: 1 }, NOW)).partial).toBe(false)
  })

  it('says no tier answered when both fail, never an empty clean answer', async () => {
    const h = harness(() => new Error('boom'), new Error('no provider registered'))
    const out = await readOpsLogs(h.ports, {}, NOW)
    expect(out.tier).toBe('none')
    expect(out.groups).toBeUndefined()
    expect(out.unavailable).toEqual({ ring: 'failed', sources: 'unavailable' })
  })

  it('clamps the window to a day', async () => {
    const h = harness((source) => page([], source))
    const out = await readOpsLogs(h.ports, { windowMinutes: 1440 }, NOW)
    expect(out.window.untilMs - out.window.sinceMs).toBe(1440 * 60_000)
  })
})

describe('readOpsLogs scrub and bounds', () => {
  it('masks a credential in a message that reaches the answer', async () => {
    const h = harness((source) =>
      page([line(1_000, 'connect failed rtsp://admin:hunter2hunter2@cam.local/stream')], source),
    )
    const out = await readOpsLogs(h.ports, {}, NOW)
    const wire = JSON.stringify(out)
    expect(wire).toContain('connect failed')
    expect(wire).not.toContain('hunter2hunter2')
  })

  it('never returns meta', async () => {
    const h = harness((source) =>
      page([line(1_000, 'x', { meta: { token: 'abcdef0123456789abcdef' } })], source),
    )
    expect(JSON.stringify(await readOpsLogs(h.ports, {}, NOW))).not.toContain(
      'abcdef0123456789abcdef',
    )
  })

  it('cuts a very long message and counts the cut', async () => {
    const h = harness((source) =>
      page([line(1_000, 'z'.repeat(OPS_LOGS_MESSAGE_CHAR_LIMIT * 3))], source),
    )
    const out = await readOpsLogs(h.ports, {}, NOW)
    expect(out.messagesTruncated).toBe(1)
    expect(out.groups?.[0]?.message.length).toBeLessThan(OPS_LOGS_MESSAGE_CHAR_LIMIT + 20)
  })

  it('says the page was cut when the source did not finish', async () => {
    const h = harness((source) => page([line(1_000, 'a')], source, { done: false }))
    expect((await readOpsLogs(h.ports, {}, NOW)).partial).toBe(true)
  })

  it('counts the groups it cut', async () => {
    const entries = Array.from({ length: 60 }, (_, i) =>
      line(
        1_000 + i,
        `distinct kind ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(i / 26)]} message`,
      ),
    )
    const h = harness((source) => page(entries, source))
    const out = await readOpsLogs(h.ports, {}, NOW)
    expect(out.groups).toHaveLength(40)
    expect(out.groupsTruncated).toBe(20)
  })
})

describe('readOpsLogs around', () => {
  it('returns the lines around the first match, oldest first, read with the matched device and a 30 s radius', async () => {
    const at = 600_000
    const lines = [
      line(at + 2_000, 'before-2'),
      line(at + 1_000, 'before-1'),
      line(at, 'the track 08mfhfsja4 was born'),
      line(at - 1_000, 'after-1'),
    ]
    const h = harness((source, query) =>
      page(query.text === '08mfhfsja4' ? [lines[2] as LogReadEntry] : lines, source),
    )
    const out = await readOpsLogs(
      h.ports,
      { around: '08mfhfsja4', windowMinutes: 60, contextLines: 1 },
      NOW,
    )
    expect(out.context?.lines.map((l) => l.message)).toEqual([
      'before-1',
      'the track 08mfhfsja4 was born',
      'after-1',
    ])
    expect(out.context?.matchedAt).toBe(new Date(NOW - at).toISOString())
    const second = h.reads.at(-1)?.query
    expect(second?.deviceId).toBe(584)
    expect((second?.until ?? 0) - (second?.since ?? 0)).toBe(2 * OPS_LOGS_CONTEXT_RADIUS_MS)
    expect(out.groups).toBeUndefined()
  })

  it('reports no match as a null matchedAt with the tier that looked', async () => {
    const h = harness((source) => page([], source))
    const out = await readOpsLogs(h.ports, { around: 'nope' }, NOW)
    expect(out.context).toEqual({ around: 'nope', matchedAt: null, lines: [] })
  })
})
