import { EventEmitter } from 'node:events'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ECHO_SPEAK_CALL_DEADLINE_MS,
  ECHO_SPEAK_COALESCE_WINDOW_MS,
  ECHO_SPEAK_DEADLINE_MS,
} from '../speak/constants.js'
import { startAlexaWorker, type WorkerChild } from '../speak/worker-client.js'
import { SpeakNotSentError, SpeakOutcomeUnknownError } from '../speak/worker-protocol.js'

interface Pipe {
  readonly child: WorkerChild
  readonly sent: () => Array<Record<string, unknown>>
  readonly reply: (line: unknown) => void
}

function pipe(): Pipe {
  const stdout = new EventEmitter()
  const written: string[] = []
  const child: WorkerChild = {
    stdin: { write: (chunk: string) => void written.push(chunk) },
    stdout: { on: (_e, listener) => void stdout.on('data', listener) },
    stderr: { on: () => undefined },
    on: () => undefined,
    kill: () => undefined,
  }
  return {
    child,
    sent: () => written.map((line) => JSON.parse(line) as Record<string, unknown>),
    reply: (line) => void stdout.emit('data', Buffer.from(`${JSON.stringify(line)}\n`)),
  }
}

interface LogLine {
  readonly level: 'debug' | 'info' | 'warn'
  readonly message: string
  readonly extras: {
    tags?: { deviceId?: number }
    meta?: Record<string, unknown>
  }
}

function capture(): { logger: IScopedLogger; lines: LogLine[] } {
  const lines: LogLine[] = []
  const logger: IScopedLogger = {
    debug: (message, extras) => void lines.push({ level: 'debug', message, extras: extras ?? {} }),
    info: (message, extras) => void lines.push({ level: 'info', message, extras: extras ?? {} }),
    warn: (message, extras) => void lines.push({ level: 'warn', message, extras: extras ?? {} }),
    error() {},
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

function boot(): {
  p: Pipe
  worker: ReturnType<typeof startAlexaWorker>
  lines: LogLine[]
} {
  const p = pipe()
  const { logger, lines } = capture()
  const worker = startAlexaWorker({
    pythonPath: 'py',
    scriptPath: 'w.py',
    env: {},
    logger,
    spawnChild: () => p.child,
  })
  return { p, worker, lines }
}

const ok = (id: string, serials: readonly string[]): Record<string, unknown> => ({
  id,
  ok: true,
  result: { outcomes: serials.map((targetId) => ({ targetId, ok: true })) },
})

describe('Echo speech lane: one call per text, a deadline, an honest answer when it is cut', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** A blocker keeps the lane busy so the burst queues behind it. */
  async function busyLane(): Promise<ReturnType<typeof boot> & { blocker: Promise<unknown> }> {
    const b = boot()
    const blocker = b.worker
      .request({ op: 'announce', targets: ['b'], text: 'blocker' })
      .catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    expect(b.p.sent()).toHaveLength(1)
    return { ...b, blocker }
  }

  it('sends announcements with the same text that queued behind a busy lane as ONE call, each caller gets its own answer', async () => {
    const { p, worker, blocker } = await busyLane()
    const a = worker.request({ op: 'announce', targets: ['s1'], text: 'door' }, { deviceId: 7 })
    const b = worker.request({ op: 'announce', targets: ['s2'], text: 'door' })
    const c = worker.request({ op: 'announce', targets: ['s3'], text: 'door' })
    p.reply(ok('1', ['b']))
    await blocker
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    const sent = p.sent()
    expect(sent).toHaveLength(2)
    expect(sent[1]).toMatchObject({ op: 'announce', text: 'door', targets: ['s1', 's2', 's3'] })
    p.reply(ok('2', ['s1', 's2', 's3']))
    expect(await a).toEqual({ outcomes: [{ targetId: 's1', ok: true }] })
    expect(await b).toEqual({ outcomes: [{ targetId: 's2', ok: true }] })
    expect(await c).toEqual({ outcomes: [{ targetId: 's3', ok: true }] })
  })

  it('never merges a different text or a different kind, and keeps their order', async () => {
    const { p, worker, blocker } = await busyLane()
    const one = worker.request({ op: 'announce', targets: ['s1'], text: 'door' })
    const two = worker.request({ op: 'announce', targets: ['s2'], text: 'garage' })
    const three = worker.request({ op: 'speak', targets: ['s3'], text: 'door' })
    p.reply(ok('1', ['b']))
    await blocker
    for (const id of ['2', '3', '4']) {
      await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
      p.reply(ok(id, ['s1', 's2', 's3']))
    }
    await Promise.all([one, two, three])
    expect(
      p
        .sent()
        .slice(1)
        .map((m) => [m.op, m.text, m.targets]),
    ).toEqual([
      ['announce', 'door', ['s1']],
      ['announce', 'garage', ['s2']],
      ['speak', 'door', ['s3']],
    ])
  })

  it('the same target asked twice for the same text is sent once and both callers get its outcome', async () => {
    const { p, worker, blocker, lines } = await busyLane()
    const a = worker.request({ op: 'announce', targets: ['s1', 's2'], text: 'door' })
    const b = worker.request({ op: 'announce', targets: ['s2'], text: 'door' }, { deviceId: 9 })
    p.reply(ok('1', ['b']))
    await blocker
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    expect(p.sent()[1]).toMatchObject({ targets: ['s1', 's2'] })
    p.reply(ok('2', ['s1', 's2']))
    expect(await a).toEqual({
      outcomes: [
        { targetId: 's1', ok: true },
        { targetId: 's2', ok: true },
      ],
    })
    expect(await b).toEqual({ outcomes: [{ targetId: 's2', ok: true }] })
    const merged = lines.find((l) => l.message.includes('merged'))
    expect(merged?.extras.tags).toEqual({ deviceId: 9 })
    expect(merged?.extras.meta).toMatchObject({ sameTargetTwice: 1, callers: 2 })
  })

  it('holds a first call on an idle lane only for the short window, and a second one inside it joins', async () => {
    const { p, worker } = boot()
    const a = worker.request({ op: 'announce', targets: ['s1'], text: 'door' })
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS - 50)
    expect(p.sent()).toHaveLength(0)
    const b = worker.request({ op: 'announce', targets: ['s2'], text: 'door' })
    await vi.advanceTimersByTimeAsync(50)
    expect(p.sent()).toHaveLength(1)
    expect(p.sent()[0]).toMatchObject({ targets: ['s1', 's2'] })
    p.reply(ok('1', ['s1', 's2']))
    await Promise.all([a, b])
  })

  it('refuses a request that expired while queued as not sent, and never sends it', async () => {
    const { p, worker, blocker, lines } = await busyLane()
    const late = worker.request({ op: 'announce', targets: ['s1'], text: 'door' }, { deviceId: 4 })
    const caught = late.catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_DEADLINE_MS)
    expect(await caught).toBeInstanceOf(SpeakNotSentError)
    p.reply(ok('1', ['b']))
    await blocker
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    expect(p.sent()).toHaveLength(1)
    const log = lines.find((l) => l.message.includes('expired in the queue'))
    expect(log?.extras.tags).toEqual({ deviceId: 4 })
  })

  it('an expired caller leaves its targets out of the merged call; the others still go', async () => {
    const { p, worker, blocker } = await busyLane()
    const early = worker.request({ op: 'announce', targets: ['s1'], text: 'door' })
    const caught = early.catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_DEADLINE_MS - 1000)
    const fresh = worker.request({ op: 'announce', targets: ['s2'], text: 'door' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(await caught).toBeInstanceOf(SpeakNotSentError)
    p.reply(ok('1', ['b']))
    await blocker
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    expect(p.sent()[1]).toMatchObject({ targets: ['s2'] })
    p.reply(ok('2', ['s2']))
    expect(await fresh).toEqual({ outcomes: [{ targetId: 's2', ok: true }] })
  })

  it('a call that left and has no answer at the deadline is outcome unknown, and its late reply is dropped', async () => {
    const { p, worker } = boot()
    const first = worker.request({ op: 'announce', targets: ['s1'], text: 'door' }, { deviceId: 3 })
    const caught = first.catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    expect(p.sent()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_DEADLINE_MS)
    const err = await caught
    expect(err).toBeInstanceOf(SpeakOutcomeUnknownError)
    expect(String(err)).toContain('outcome unknown')
    const next = worker.request({ op: 'announce', targets: ['s2'], text: 'garage' })
    p.reply(ok('1', ['s1']))
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    p.reply(ok('2', ['s2']))
    expect(await next).toEqual({ outcomes: [{ targetId: 's2', ok: true }] })
  })

  it('tells the worker to cut its own call, never past the caller deadline and never past the call bound', async () => {
    const { p, worker } = boot()
    void worker.request({ op: 'announce', targets: ['s1'], text: 'door' }).catch(() => undefined)
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    expect(p.sent()[0]?.deadlineMs).toBe(ECHO_SPEAK_CALL_DEADLINE_MS)
  })

  it('a worker that exits with a speak in flight answers outcome unknown, not failed', async () => {
    const stdout = new EventEmitter()
    const closers: Array<(code: number | null) => void> = []
    const child: WorkerChild = {
      stdin: { write: () => undefined },
      stdout: { on: (_e, listener) => void stdout.on('data', listener) },
      stderr: { on: () => undefined },
      on: (event, listener) => {
        if (event === 'close') closers.push(listener as (code: number | null) => void)
      },
      kill: () => undefined,
    }
    const worker = startAlexaWorker({
      pythonPath: 'py',
      scriptPath: 'w.py',
      env: {},
      spawnChild: () => child,
      schedule: () => undefined,
    })
    const call = worker.request({ op: 'speak', targets: ['s1'], text: 'door' })
    const caught = call.catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(ECHO_SPEAK_COALESCE_WINDOW_MS)
    for (const close of closers) close(1)
    expect(await caught).toBeInstanceOf(SpeakOutcomeUnknownError)
  })
})
