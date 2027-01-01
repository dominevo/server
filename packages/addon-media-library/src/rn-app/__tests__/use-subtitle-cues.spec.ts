// @vitest-environment jsdom
/** What is read of the subtitles, and what happens when it cannot be: bounded tries, then the system's. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import {
  CUE_RETRY_MS,
  CUE_TIMEOUT_MS,
  useSubtitleCues,
  type CueSource,
} from '../use-subtitle-cues.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'

type Answer = string | 'hang' | undefined
const served = new Map<string, Answer>()
const asked: string[] = []

beforeEach(() => {
  resetFakeHost()
  served.clear()
  asked.length = 0
  vi.useFakeTimers()
  vi.stubGlobal('fetch', (url: string, init?: { signal?: AbortSignal }) => {
    asked.push(url)
    const body = served.get(url)
    if (body === 'hang')
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    return Promise.resolve({
      ok: body !== undefined,
      status: body === undefined ? 404 : 200,
      text: async () => body,
    })
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const BASE = 'https://hub.example/s/'
const FILE: CueSource = { kind: 'file', url: `${BASE}film.vtt` }
const rendition = (name: string): CueSource => ({
  kind: 'rendition',
  url: `${BASE}index.m3u8`,
  name,
})
const master = ['A', 'B']
  .map((n) => `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="${n}",URI="${n}.m3u8"`)
  .join('\n')
const vtt = (line: string): string => `WEBVTT\n\n00:01.000 --> 00:02.000\n${line}\n`

function serveRendition(name: string, line: Answer): void {
  served.set(`${BASE}index.m3u8`, `#EXTM3U\n${master}\n`)
  served.set(`${BASE}${name}.m3u8`, `#EXTM3U\n#EXTINF:600.0,\n${name}-0.vtt\n`)
  served.set(`${BASE}${name}-0.vtt`, line)
}

/** In steps: what a timer asks of React is drawn before the next one is due. */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left >= 0; left -= 1000) {
    await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 1000))))
  }
}
const count = (url: string): number => asked.filter((u) => u === url).length
const warnings = (): number => fakeHost.logs.filter((l) => l.level === 'warn').length

const hook = (source: CueSource | null) =>
  renderHook(({ source: s, ms }) => useSubtitleCues(s, ms), {
    initialProps: { source, ms: 0 },
  })

describe('a piece that keeps failing', () => {
  it('is tried a few times, further apart, then the cues are given up with one warning', async () => {
    serveRendition('A', undefined)
    const view = hook(rendition('A'))
    await pass(0)
    expect(count(`${BASE}A-0.vtt`)).toBe(1)
    await pass(CUE_RETRY_MS)
    expect(count(`${BASE}A-0.vtt`)).toBe(2)
    // the next one waits twice as long
    await pass(CUE_RETRY_MS)
    expect(count(`${BASE}A-0.vtt`)).toBe(2)
    await pass(10 * 60_000)
    expect(count(`${BASE}A-0.vtt`)).toBe(4)
    expect(view.result.current.failed).toBe(true)
    expect(warnings()).toBe(1)
  })

  it('a piece that is only late is still read', async () => {
    serveRendition('A', undefined)
    const view = hook(rendition('A'))
    await pass(0)
    served.set(`${BASE}A-0.vtt`, vtt('late'))
    await pass(CUE_RETRY_MS)
    expect(view.result.current.cues).toHaveLength(1)
    expect(view.result.current.failed).toBe(false)
  })
})

describe('a file or a list that cannot be read', () => {
  it('is tried a bounded number of times, with one warning', async () => {
    const view = hook(FILE)
    await pass(10 * 60_000)
    expect(count(FILE.url)).toBe(4)
    expect(view.result.current.failed).toBe(true)
    expect(warnings()).toBe(1)
  })

  it('that never answers is given a time limit', async () => {
    served.set(FILE.url, 'hang')
    const view = hook(FILE)
    await pass(CUE_TIMEOUT_MS)
    expect(view.result.current.failed).toBe(true)
  })

  it('a list that never answers, too', async () => {
    served.set(`${BASE}index.m3u8`, 'hang')
    const view = hook(rendition('A'))
    await pass(CUE_TIMEOUT_MS)
    expect(view.result.current.failed).toBe(true)
  })

  it('starts again with a changed track, and with a restarted stream', async () => {
    const view = hook(FILE)
    await pass(10 * 60_000)
    view.rerender({ source: null, ms: 0 })
    served.set(FILE.url, vtt('back'))
    view.rerender({ source: FILE, ms: 0 })
    await pass(0)
    expect(view.result.current).toMatchObject({ failed: false })
    expect(view.result.current.cues).toHaveLength(1)
  })

  it('pieces given up are asked again when the track is chosen again', async () => {
    serveRendition('A', undefined)
    const view = hook(rendition('A'))
    await pass(10 * 60_000)
    view.rerender({ source: null, ms: 0 })
    served.set(`${BASE}A-0.vtt`, vtt('back'))
    view.rerender({ source: rendition('A'), ms: 0 })
    await pass(0)
    expect(view.result.current.failed).toBe(false)
    expect(view.result.current.cues).toHaveLength(1)
  })
})

describe('coming back to a track already read', () => {
  it('shows its cues at once, after another whose list failed', async () => {
    serveRendition('A', vtt('first'))
    const view = hook(rendition('A'))
    await pass(0)
    expect(view.result.current.cues).toHaveLength(1)
    view.rerender({ source: rendition('B'), ms: 0 })
    await pass(0)
    expect(view.result.current.failed).toBe(true)
    // nothing more can be read of anything
    served.set(`${BASE}index.m3u8`, 'hang')
    view.rerender({ source: rendition('A'), ms: 0 })
    await pass(0)
    expect(view.result.current.failed).toBe(false)
    expect(view.result.current.cues).toHaveLength(1)
  })
})
