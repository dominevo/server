/** The lines of a chat against a reader that is slow, or gone (D447). */
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LineWriter, type LineSink } from '../assist/line-writer.js'
import { createTestLogger } from './support/logger.js'

class FakeSink extends EventEmitter implements LineSink {
  readonly lines: string[] = []
  takes = true
  writableEnded = false
  destroyed = false
  write(line: string): boolean {
    this.lines.push(line)
    return this.takes
  }
  end(): void {
    this.writableEnded = true
  }
  destroy(): void {
    this.destroyed = true
  }
}

function make() {
  const sink = new FakeSink()
  const log = createTestLogger()
  const onCut = vi.fn()
  const writer = new LineWriter(sink, {
    logger: log.logger,
    pingMs: 10_000,
    stallMs: 30_000,
    onCut,
  })
  return { sink, writer, onCut, entries: log.entries }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('LineWriter', () => {
  it('holds the next line until the socket has drained', async () => {
    const { sink, writer, onCut } = make()
    sink.takes = false
    let taken = false
    const sent = writer.send({ type: 'text', delta: 'a' }).then(() => {
      taken = true
    })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(taken).toBe(false)
    sink.takes = true
    sink.emit('drain')
    await sent
    expect(taken).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onCut).not.toHaveBeenCalled()
    writer.end()
  })

  it('cuts a peer that never drains, says so, and lets the run go', async () => {
    const { sink, writer, onCut, entries } = make()
    sink.takes = false
    const sent = writer.send({ type: 'text', delta: 'a' })
    await vi.advanceTimersByTimeAsync(30_000)
    await sent
    expect(sink.destroyed).toBe(true)
    expect(onCut).toHaveBeenCalledTimes(1)
    expect(entries.some((e) => /did not take/.test(e.message))).toBe(true)
  })

  it('writes no ping on top of a line the socket has not taken', async () => {
    const { sink, writer } = make()
    sink.takes = false
    void writer.send({ type: 'text', delta: 'a' })
    await vi.advanceTimersByTimeAsync(25_000)
    expect(sink.lines).toHaveLength(1)
  })

  it('pings only after ten seconds without a line', async () => {
    const { sink, writer } = make()
    await writer.send({ type: 'phase', phase: 'thinking' })
    await vi.advanceTimersByTimeAsync(9_000)
    await writer.send({ type: 'text', delta: 'a' })
    await vi.advanceTimersByTimeAsync(9_999)
    expect(sink.lines).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(sink.lines.at(-1)).toBe('{"type":"ping"}\n')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sink.lines).toHaveLength(4)
    writer.end()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sink.lines).toHaveLength(4)
    expect(sink.writableEnded).toBe(true)
  })

  it('a reader that left releases a waiting line and gets no more', async () => {
    const { sink, writer } = make()
    sink.takes = false
    const sent = writer.send({ type: 'text', delta: 'a' })
    writer.closed()
    await sent
    await writer.send({ type: 'text', delta: 'b' })
    expect(sink.lines).toHaveLength(1)
  })
})
