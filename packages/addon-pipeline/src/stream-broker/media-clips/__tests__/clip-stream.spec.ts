/**
 * A stream of the media protocol that starts in a clip (planning#1368): what the page is told, what
 * every command does, and what is let go when it ends. The clip is a real file and the feeder is the
 * one of the WebRTC view; only the provider is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOW, SyntheticCamera } from '../../media-session/__tests__/fixtures/synthetic-camera.js'
import {
  HOME,
  OPEN_GATE,
  openLive,
  SessionRig,
} from '../../media-session/__tests__/fixtures/session-rig.js'
import { fakeAllTime } from '../../media-recorded/__tests__/fixtures/recorded-rig.js'
import type { StreamGate } from '../../media-session/index.js'
import { CLIP_UNASKED_KEPT_MS, CLIPS_PER_CONNECTION, CLIPS_PER_PERSON } from '../limits.js'
import { ClipPlaces } from '../index.js'
import { CAMERA, ClipRig, HEVC, PICTURES, PROVIDER, URL_OF_CLIP } from './fixtures/clip-rig.js'

const STREAM = { stream: 1 } as const

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

describe.each(['web-socket', 'data-channel'] as const)('a clip on a %s', (carrier) => {
  it('plays from its first picture to its end, and says what is known of it', async () => {
    const rig = new ClipRig(carrier)
    rig.openClip()
    await rig.run(3_500)
    const words = rig.page.texts.map(({ t }) => t)
    expect(words.indexOf('opened')).toBeLessThan(words.indexOf('clipInfo'))
    expect(words.indexOf('opened')).toBeLessThan(words.indexOf('run'))
    expect(rig.said('opened')).toMatchObject([
      { served: 'low', codecPath: 'as-is', audio: false, talk: false, recorded: false },
    ])
    expect(rig.runs()).toMatchObject([{ source: 'clip', atMs: 0, rate: 1 }])
    expect(rig.shown()).toHaveLength(30)
    expect(rig.newest()).toBeGreaterThan(1_900)
    expect(rig.said('clipInfo').at(-1)).toEqual({
      ...{ t: 'clipInfo', stream: 1, durationMs: 2_000 },
      ...{ audio: false, audioReason: 'no-track', incomplete: null },
      ...{ seekBack: false, drag: false, rates: [0.25, 0.5, 1, 1.5, 2, 4, 8] },
    })
    expect(rig.said('ended')).toEqual([
      { t: 'ended', stream: 1, reason: 'clip-end', fallback: false },
    ])
    expect(rig.page.refusals).toEqual([])
    expect(rig.said('refused')).toEqual([])
  })

  it('stands still, goes on and changes its speed, each with its own number', async () => {
    const rig = new ClipRig(carrier)
    rig.openClip()
    await rig.run(500)
    rig.ask({ t: 'pause', ...STREAM })
    await rig.run(100)
    const at = rig.newest()
    await rig.run(500)
    expect(rig.newest()).toBe(at)
    expect(rig.said('state').at(-1)).toMatchObject({ state: 'paused' })
    rig.ask({ t: 'resume', ...STREAM, cmd: 5 })
    await rig.run(100)
    expect(rig.runs().at(-1)).toMatchObject({ rate: 1, cmd: 5 })
    rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 6 })
    await rig.run(400)
    expect(rig.runs().at(-1)).toMatchObject({ rate: 2, cmd: 6 })
    expect(rig.newest()).toBeGreaterThan(at + 500)
    expect(rig.said('refused')).toEqual([])
  })

  it('a pause that is there already, and a resume of what runs, change nothing', async () => {
    const rig = new ClipRig(carrier)
    rig.openClip()
    await rig.run(400)
    const said = (): number => rig.page.texts.length
    const before = said()
    rig.ask({ t: 'resume', ...STREAM, cmd: 5 })
    await rig.run(200)
    expect(said()).toBe(before)
    rig.ask({ t: 'pause', ...STREAM })
    await rig.run(100)
    const paused = said()
    const at = rig.newest()
    rig.ask({ t: 'pause', ...STREAM, cmd: 6 })
    await rig.run(200)
    expect([said(), rig.newest()]).toEqual([paused, at])
    // The number of the one that changed nothing is on no later answer.
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_200 })
    await rig.run(100)
    expect(rig.runs().at(-1)).not.toHaveProperty('cmd')
  })

  it('a resume of what is on its way does not take the number of a speed that waits', async () => {
    const rig = new ClipRig(carrier)
    rig.provider.arrivesWhole = false
    rig.openClip()
    await rig.run(20)
    const half = Math.round(PICTURES.length / 2)
    rig.provider.arrives(0, half)
    await rig.run(200)
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_500, cmd: 4 })
    rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 5 })
    rig.ask({ t: 'resume', ...STREAM, cmd: 6 })
    await rig.run(50)
    expect(rig.runs()).toHaveLength(1)
    rig.provider.arrives(half)
    await rig.run(200)
    expect(rig.runs().map(({ cmd, rate }) => [cmd, rate])).toEqual([
      [undefined, 1],
      [4, 1],
      [5, 2],
    ])
  })

  it('the last command wins while a position is on its way, with its own number', async () => {
    const rig = new ClipRig(carrier)
    rig.provider.arrivesWhole = false
    rig.openClip()
    await rig.run(20)
    const half = Math.round(PICTURES.length / 2)
    rig.provider.arrives(0, half)
    await rig.run(200)
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_200, cmd: 6 })
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_100, cmd: 8 })
    rig.ask({ t: 'step', ...STREAM, dir: 1 })
    rig.ask({ t: 'resume', ...STREAM, cmd: 9 })
    await rig.run(20)
    rig.provider.arrives(half)
    await rig.run(500)
    expect(rig.runs().slice(1)).toMatchObject([
      { cmd: 8, atMs: 1_000 },
      { cmd: 9, rate: 1 },
    ])
    expect(rig.newest()).toBeGreaterThan(1_400)
  })

  it('a speed that waits for a position keeps its number when another position overtakes', async () => {
    const rig = new ClipRig(carrier)
    rig.provider.arrivesWhole = false
    rig.openClip()
    await rig.run(20)
    const half = Math.round(PICTURES.length / 2)
    rig.provider.arrives(0, half)
    await rig.run(200)
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_200, cmd: 6 })
    rig.ask({ t: 'setRate', ...STREAM, rate: 2, cmd: 7 })
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_100, cmd: 8 })
    await rig.run(20)
    rig.provider.arrives(half)
    await rig.run(100)
    expect(rig.runs().map(({ cmd, rate }) => [cmd, rate])).toEqual([
      [undefined, 1],
      [8, 1],
      [7, 2],
    ])
  })

  it('goes forward to a position, and back as far as it was kept', async () => {
    const rig = new ClipRig(carrier)
    rig.openClip()
    await rig.run(300)
    rig.ask({ t: 'pause', ...STREAM })
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_500, cmd: 7 })
    await rig.run(100)
    // From the keyframe before it, the pictures up to it only to be decoded.
    expect(rig.runs().at(-1)).toMatchObject({ atMs: 1_000, cmd: 7 })
    expect(rig.newest()).toBeGreaterThan(1_400)
    expect(rig.newest()).toBeLessThanOrEqual(1_500)
    rig.ask({ t: 'seek', ...STREAM, atMs: 1_100, cmd: 8 })
    await rig.run(100)
    expect(rig.runs().at(-1)).toMatchObject({ atMs: 1_000, cmd: 8 })
    expect(rig.newest()).toBeLessThanOrEqual(1_100)
    rig.ask({ t: 'seek', ...STREAM, atMs: 100, cmd: 9 })
    await rig.run(100)
    expect(rig.said('refused')).toMatchObject([
      { command: 'seek', reason: 'command-unsupported', cmd: 9 },
    ])
  })

  it('goes one picture forward, and refuses by name what a stream cannot do', async () => {
    const rig = new ClipRig(carrier)
    rig.openClip()
    await rig.run(300)
    rig.ask({ t: 'pause', ...STREAM })
    await rig.run(100)
    const shown = rig.shown().length
    rig.ask({ t: 'step', ...STREAM, dir: 1 })
    await rig.run(50)
    expect(rig.shown()).toHaveLength(shown + 1)
    rig.ask({ t: 'step', ...STREAM, dir: -1, cmd: 1 })
    rig.ask({ t: 'scrubStart', ...STREAM })
    rig.ask({ t: 'scrubTo', ...STREAM, atMs: 1_000, cmd: 2 })
    rig.ask({ t: 'setRate', ...STREAM, rate: -1, cmd: 3 })
    rig.ask({ t: 'setProfile', ...STREAM, profile: 'high' })
    await rig.run(50)
    const refused = rig.said('refused').map(({ command, reason, cmd }) => [command, reason, cmd])
    const reason = 'command-unsupported'
    expect(refused).toEqual([
      ['step', reason, 1],
      ['scrubStart', reason, undefined],
      ['scrubTo', reason, 2],
      ['setRate', reason, 3],
      ['setProfile', reason, undefined],
    ])
    rig.ask({ t: 'resume', ...STREAM })
    await rig.run(300)
    expect(rig.newest()).toBeGreaterThan(500)
  })

  it('does not touch the live camera, and wakes it only with the open', async () => {
    const rig = new ClipRig(carrier)
    rig.openClip({ profile: 'high' }, 1, 1_000)
    await rig.run(500)
    expect(rig.openedWithSound).toEqual([])
    expect(rig.provider.access.dial.mock.calls).toEqual([
      [
        {
          ...{ deviceId: CAMERA, clipId: 'clip-7', provider: PROVIDER, profile: 'high' },
          ...{ wake: 'authorised', audio: 'opus' },
        },
      ],
    ])
    expect(rig.runs()[0]).toMatchObject({ atMs: 1_000 })
  })

  it('goes live, lets the clip go, and has no clip to come back to', async () => {
    const rig = new ClipRig(carrier)
    rig.cameras.set(CAMERA, new SyntheticCamera(rig.clock, LOW))
    rig.openClip()
    await rig.run(400)
    rig.ask({ t: 'goLive', ...STREAM, cmd: 4 })
    await rig.run(1_500)
    expect(rig.runs().at(-1)).toMatchObject({ source: 'live', cmd: 4 })
    expect(rig.provider.socket.destroy).toHaveBeenCalled()
    expect(rig.places.size).toBe(0)
    expect(rig.said('ended')).toEqual([])
    rig.ask({ t: 'seek', ...STREAM, atMs: 100, cmd: 5 })
    await rig.run(50)
    expect(rig.said('refused')).toMatchObject([{ command: 'seek', cmd: 5 }])
  })
})

describe('a clip that does not open', () => {
  it.each([
    ['catalog-miss', 'not-found'],
    ['no-file-for-window', 'not-found'],
    ['sleeping', 'battery-asleep'],
    ['wake-timeout', 'battery-unavailable'],
    ['fetch-failed', 'source-unavailable'],
  ])('%s is refused with %s, once in the log and without an address', async (code, reason) => {
    const rig = new ClipRig()
    rig.provider.answer = { kind: 'refused', code, detail: 'said by the provider' }
    rig.openClip()
    await rig.run(100)
    expect(rig.page.texts.filter(({ t }) => t !== 'welcome' && t !== 'state')).toEqual([
      { t: 'refused', stream: 1, command: 'open', reason, fallback: false },
    ])
    expect(rig.lines('media stream: a clip is refused')).toMatchObject([
      { deviceId: CAMERA, meta: { reason, clipId: 'clip-7', provider: PROVIDER } },
    ])
    expect(rig.places.size).toBe(0)
  })

  it.each([
    'Capability "videoclips": device 101 is not bound to provider "x". Bound providers: y.',
    'Capability "videoclips.dialClipStream": no service answers provider "x". Candidates: y, z.',
    "native-provider: no provider for 'videoclips' on device '101'",
    'Capability "videoclips" not registered for device 101',
  ])('a provider that this camera does not have is not-found: %s', async (detail) => {
    const rig = new ClipRig()
    rig.provider.answer = { kind: 'refused', code: 'fetch-failed', detail }
    rig.openClip()
    await rig.run(100)
    expect(rig.said('refused')).toMatchObject([{ reason: 'not-found', fallback: false }])
  })

  it('a long clip id is cut on every line, also where the provider repeats it', async () => {
    const clipId = 'k'.repeat(400)
    const start = { kind: 'clip', clipId, provider: PROVIDER, offsetMs: 0 } as const
    const plays = new ClipRig()
    plays.openClip({ start })
    await plays.run(300)
    const fails = new ClipRig()
    fails.provider.answer = { kind: 'refused', code: 'catalog-miss', detail: `no ${clipId} here` }
    fails.openClip({ start })
    await fails.run(100)
    for (const { logger } of [plays, fails]) {
      const lines = [logger.info, logger.warn].map((level) => vi.mocked(level).mock.calls)
      const written = JSON.stringify(lines)
      expect(written).toContain('k'.repeat(128))
      expect(written).not.toContain('k'.repeat(129))
    }
  })

  it('outside the reach is the same not-found, and nobody is asked', async () => {
    const enter = vi.fn<StreamGate['enter']>(() => ({
      ok: false,
      detail: 'outside',
      refusal: { reason: 'not-found', fallback: false },
    }))
    const rig = new ClipRig('web-socket', { gate: { ...OPEN_GATE, enter } })
    rig.openClip()
    await rig.run(100)
    expect(rig.said('refused')).toMatchObject([{ reason: 'not-found', fallback: false }])
    expect(rig.provider.access.dial).not.toHaveBeenCalled()
  })

  it.each([
    [{ yes: [], no: [] }, 'codec-unasked'],
    [{ yes: [], no: ['hvc1.1.6.L30.90'] }, 'codec-unsupported'],
  ])('a device that takes %j is told %s before a picture', async (accept, reason) => {
    const rig = new ClipRig()
    rig.provider.bytes = HEVC
    rig.openClip({ accept })
    await rig.run(200)
    const [refusal] = rig.said('refused')
    expect(refusal).toMatchObject({ command: 'open', reason, fallback: false })
    expect(refusal?.codec).toMatch(/^hvc1\./)
    expect(rig.page.units(1)).toEqual([])
    // One that asks its device may come back for it.
    if (reason === 'codec-unasked') await rig.run(CLIP_UNASKED_KEPT_MS)
    expect(rig.provider.socket.destroy).toHaveBeenCalled()
    expect(rig.places.size).toBe(0)
  })

  it('is given up after 45 s, and its place is free when the provider has answered', async () => {
    const rig = new ClipRig()
    let answer = (): void => {}
    rig.provider.gate = new Promise((resolve) => {
      answer = resolve
    })
    rig.openClip()
    await rig.run(44_000)
    expect(rig.said('refused')).toEqual([])
    await rig.run(1_100)
    expect(rig.said('refused')).toMatchObject([{ command: 'open', reason: 'source-unavailable' }])
    expect(rig.places.size).toBe(1)
    answer()
    await rig.run(10)
    expect(rig.places.size).toBe(0)
    expect(rig.provider.opened).toEqual([])
  })

  it('more clips than a connection and a person may have are refused as busy', async () => {
    const places = new ClipPlaces()
    const tabs = Array.from(
      { length: CLIPS_PER_PERSON / CLIPS_PER_CONNECTION + 1 },
      () => new ClipRig('web-socket', { places, person: 'ann' }),
    )
    const [first, , last] = tabs
    for (const tab of tabs.slice(0, 2)) for (const stream of [1, 2, 3]) tab.openClip({}, stream)
    last?.openClip()
    for (const tab of tabs) await tab.run(50)
    expect(first?.said('refused')).toMatchObject([{ stream: 3, reason: 'busy' }])
    expect(last?.said('refused')).toMatchObject([{ stream: 1, reason: 'busy' }])
    first?.ask({ t: 'close', stream: 1 })
    await first?.run(20)
    last?.openClip({}, 2)
    await last?.run(100)
    expect(last?.said('opened')).toHaveLength(1)
  })
})

describe('the end of a clip', () => {
  it('what the provider says of it reaches the page', async () => {
    const rig = new ClipRig()
    rig.provider.report = { code: 'stream-short', reason: 'cut by the camera' }
    rig.openClip()
    await rig.run(100)
    expect(rig.said('clipInfo').at(-1)).toMatchObject({ incomplete: 'stream-short' })
  })

  it('a length that is not known yet is null, and comes when it is', async () => {
    const rig = new ClipRig()
    rig.provider.arrivesWhole = false
    rig.openClip()
    await rig.run(20)
    rig.provider.arrives(0)
    await rig.run(100)
    expect(rig.said('clipInfo')).toMatchObject([{ durationMs: null }])
    rig.provider.handlers?.onEnd(null)
    await rig.run(20)
    expect(rig.said('clipInfo').at(-1)).toMatchObject({ durationMs: 2_000 })
  })

  it('a provider that stops in the middle ends the stream, which is not the end of the clip', async () => {
    const rig = new ClipRig()
    rig.provider.arrivesWhole = false
    rig.openClip()
    await rig.run(20)
    rig.provider.arrives(0, PICTURES.length - 500)
    await rig.run(100)
    rig.provider.handlers?.onError(new Error('gone'))
    await rig.run(20)
    expect(rig.said('ended')).toEqual([
      { t: 'ended', stream: 1, reason: 'source-lost', fallback: false },
    ])
    expect(rig.places.size).toBe(0)
  })

  it.each(['close', 'loss', 'access'] as const)('%s frees the dial and the place', async (way) => {
    const rig = new ClipRig()
    rig.openClip()
    await rig.run(300)
    expect(rig.places.size).toBe(1)
    if (way === 'close') rig.ask({ t: 'close', stream: 1 })
    else if (way === 'loss') rig.session.carrierLost('gone')
    else rig.session.close('access-changed', 'the access changed')
    await rig.run(20)
    expect(rig.places.size).toBe(0)
    expect(rig.provider.socket.destroy).toHaveBeenCalled()
    const pictures = rig.page.units(1).length
    await rig.run(500)
    expect(rig.page.units(1)).toHaveLength(pictures)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('writes one line for the stream, and never the address of the clip', async () => {
    const rig = new ClipRig()
    rig.openClip()
    await rig.run(3_000)
    rig.ask({ t: 'close', stream: 1 })
    await rig.run(20)
    expect(rig.lines('media stream shows a clip')).toMatchObject([{ deviceId: CAMERA }])
    const written = JSON.stringify(
      [rig.logger.info, rig.logger.warn].map((level) => vi.mocked(level).mock.calls),
    )
    expect(rig.provider.opened).toEqual([URL_OF_CLIP])
    expect(written).not.toContain('clip-ticket')
  })
})

describe('what the hub says it has', () => {
  it('clips only where it reaches them', async () => {
    const rig = new ClipRig()
    const without = new SessionRig('web-socket', HOME)
    await rig.run(20)
    await without.run(20)
    expect(rig.said('welcome')[0]?.features).toContain('clips')
    expect(without.said('welcome')[0]?.features).not.toContain('clips')
    without.page.say({
      ...openLive(1, CAMERA),
      start: { kind: 'clip', clipId: 'clip-7', provider: PROVIDER, offsetMs: 0 },
    })
    await without.run(20)
    expect(without.said('refused')).toMatchObject([
      { command: 'open', reason: 'command-unsupported', fallback: true },
    ])
  })
})
