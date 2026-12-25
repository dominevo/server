import { describe, expect, it, vi } from 'vitest'
import { parseContentRange, rangeHeader, readRange } from '../byte-read.js'
import { READ_TIMEOUT_MS } from '../file-limits.js'
import { scriptedPlane, type ScriptedAnswer } from './fake-request.js'

const FILE = { hostId: 'h1', shareId: 's1', path: 'logs/app.log' }
const read = async (answer: ScriptedAnswer) => {
  const plane = scriptedPlane([answer])
  const result = await readRange(plane.deps, FILE, { last: 1024 }).catch((err: unknown) => err)
  return { result, sent: plane.sent()[0] }
}

describe('asking for a part', () => {
  it('names one range, with the sign-in', async () => {
    const { sent } = await read({
      status: 206,
      headers: { 'content-range': 'bytes 5-6/7' },
      body: 'ab',
    })
    expect(sent?.url).toBe(
      'https://hub.example.com/addon/net-tools/download/h1/s1?path=logs%2Fapp.log',
    )
    expect(sent?.headers).toEqual({ authorization: 'Bearer t', range: 'bytes=-1024' })
  })
  it('spells the three ranges', () => {
    expect(rangeHeader({ last: 9 })).toBe('bytes=-9')
    expect(rangeHeader({ from: 4 })).toBe('bytes=4-')
    expect(rangeHeader({ from: 4, to: 8 })).toBe('bytes=4-8')
  })
  it('reads what the answer covers', () => {
    expect(parseContentRange('bytes 7-9/12')).toEqual({ part: { from: 7, to: 9 }, size: 12 })
    expect(parseContentRange('bytes */12')).toEqual({ part: null, size: 12 })
    expect(parseContentRange('bytes 1-2/*')).toBeNull()
    expect(parseContentRange(null)).toBeNull()
  })
})

describe('what comes back', () => {
  it('a part, with where it is', async () => {
    const { result } = await read({
      status: 206,
      headers: { 'content-range': 'bytes 5-6/7' },
      body: 'ab',
    })
    expect(result).toMatchObject({ kind: 'part', from: 5, size: 7 })
  })
  it('a small whole file from a node that has no parts', async () => {
    const { result } = await read({ status: 200, headers: { 'content-length': '3' }, body: 'abc' })
    expect(result).toMatchObject({ kind: 'whole', size: 3 })
  })
  it('a large whole file is cut off before its body', async () => {
    const { result, sent } = await read({
      status: 200,
      headers: { 'content-length': '50331648' },
      body: 'abc',
    })
    expect(result).toEqual({ kind: 'unwanted', size: 50331648 })
    expect(sent).toMatchObject({ aborted: true, bodyRead: false })
  })
  it('a whole file that does not say its length is cut off too', async () => {
    const { result, sent } = await read({ status: 200, body: 'abc' })
    expect(result).toEqual({ kind: 'unwanted', size: null })
    expect(sent?.bodyRead).toBe(false)
  })
  it('past the end, with the size', async () => {
    const { result } = await read({ status: 416, headers: { 'content-range': 'bytes */0' } })
    expect(result).toEqual({ kind: 'past-end', size: 0 })
  })
  it('a refusal by its name, a broken link and a cut part as a broken link', async () => {
    expect((await read({ status: 403, body: '{"reason":"denied"}' })).result).toMatchObject({
      reason: 'denied',
      status: 403,
    })
    expect((await read({ status: 0, end: 'error' })).result).toMatchObject({ reason: 'network' })
    const cut = await read({
      status: 206,
      headers: { 'content-range': 'bytes 0-9/10' },
      body: 'abc',
    })
    expect(cut.result).toMatchObject({ reason: 'network' })
  })
  it('a read nobody answers is given up after its time, and cut off', async () => {
    vi.useFakeTimers()
    try {
      const plane = scriptedPlane([{ status: 0, end: 'never' }])
      const reading = readRange(plane.deps, FILE, { from: 0 }).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS)
      expect(await reading).toMatchObject({ reason: 'timeout' })
      expect(plane.sent()[0]).toMatchObject({ aborted: true, timeout: READ_TIMEOUT_MS })
    } finally {
      vi.useRealTimers()
    }
  })
  it('stops when the screen goes away', async () => {
    const plane = scriptedPlane([{ status: 0, end: 'never' }])
    const stop = new AbortController()
    const reading = readRange(plane.deps, FILE, { from: 0 }, stop.signal).catch((e: unknown) => e)
    stop.abort()
    expect(await reading).toMatchObject({ reason: 'aborted' })
    expect(plane.sent()[0]?.aborted).toBe(true)
  })
})
