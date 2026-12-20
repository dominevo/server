import { Readable, Writable } from 'node:stream'
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { pumpBody } from '../../moleculer/stream-file-body.js'

interface Line {
  readonly level: string
  readonly message: string
  readonly tags?: unknown
  readonly meta?: Record<string, unknown>
}

function loggerInto(lines: Line[]): IScopedLogger {
  const at =
    (level: string) =>
    (message: string, extra?: { tags?: unknown; meta?: Record<string, unknown> }): void => {
      lines.push({ level, message, ...extra })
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

/** A socket stand-in that takes one chunk and then never drains. */
function stuckSink(): Writable {
  const sink = new Writable({ highWaterMark: 1, write: () => undefined })
  return sink
}

describe('pumpBody', () => {
  it('cuts the socket when the file stream fails after the headers went out', async () => {
    const lines: Line[] = []
    const sink = new Writable({ write: (_chunk, _enc, done) => done() })
    const destroy = vi.spyOn(sink, 'destroy')
    const failing = new Readable({
      read() {
        this.push(Buffer.alloc(1024, 1))
        this.destroy(new Error('EIO'))
      },
    })
    const outcome = await pumpBody({
      stream: failing,
      res: sink,
      stallMs: 5_000,
      now: () => Date.now(),
      logger: loggerInto(lines),
      label: 'artifact',
      deviceId: 12,
      declaredBytes: 4096,
      source: 'file',
    })
    expect(outcome).toBe('cut')
    expect(destroy).toHaveBeenCalled()
    const cut = lines.filter((line) => line.message === 'peer-bytes: body cut before it was complete')
    expect(cut.map((line) => line.meta?.['branch'])).toEqual(['stream-error'])
    expect(cut[0]?.meta?.['error']).toBe('EIO')
    expect(JSON.stringify(cut[0]?.tags)).toBe('{"deviceId":12}')
  })

  it('cuts a reader that never drains, and says so with the device tag', async () => {
    const lines: Line[] = []
    const sink = stuckSink()
    const destroy = vi.spyOn(sink, 'destroy')
    const outcome = await pumpBody({
      stream: Readable.from([Buffer.alloc(64 * 1024, 1), Buffer.alloc(64 * 1024, 2)]),
      res: sink,
      stallMs: 40,
      checkEveryMs: 10,
      now: () => Date.now(),
      logger: loggerInto(lines),
      label: 'artifact',
      deviceId: 12,
      declaredBytes: 128 * 1024,
      source: 'file',
    })
    expect(outcome).toBe('cut')
    expect(sink.writableLength).toBeGreaterThan(0)
    expect(destroy).toHaveBeenCalled()
    const cut = lines.filter((line) => line.message === 'peer-bytes: body cut before it was complete')
    expect(cut.map((line) => line.meta?.['branch'])).toEqual(['stalled', 'peer-gone'])
    expect(cut.every((line) => JSON.stringify(line.tags) === '{"deviceId":12}')).toBe(true)
  })

  it('writes a whole body to a reader that keeps up, and logs it once', async () => {
    const lines: Line[] = []
    const received: Buffer[] = []
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        received.push(chunk)
        done()
      },
    })
    const outcome = await pumpBody({
      stream: Readable.from([Buffer.alloc(1000, 7)]),
      res: sink,
      stallMs: 1000,
      now: () => Date.now(),
      logger: loggerInto(lines),
      label: 'artifact',
      declaredBytes: 1000,
      source: 'file',
    })
    expect(outcome).toBe('sent')
    expect(Buffer.concat(received).length).toBe(1000)
    expect(lines.map((line) => line.message)).toEqual(['peer-bytes: body sent'])
  })
})
