/** What the hub says a clip allows: the page is told, and the hub is not asked for what it does not. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLIP,
  type ClipHubOptions,
  type ClipRig,
  clipView,
  RATES,
  UNASKED_KEPT_MS,
} from './clip-hub'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const state = (view: ClipRig): unknown => view.clipStates().at(-1)
const refused = (view: ClipRig): readonly string[] =>
  view.of('refused').map(({ command, reason }) => `${command} ${reason}`)
const at = (view: ClipRig): number => view.offset() ?? Number.NaN
const rates = (view: ClipRig): readonly number[] => view.of('rate').map(({ rate }) => rate)
const from = (offsetMs: number) => ({ start: { kind: 'clip', ...CLIP, offsetMs } }) as const

describe('the news of a clip', () => {
  it.each([
    ['a camera that only goes on', {}, { seekBack: false, drag: false, rates: RATES }],
    [
      'a camera that begins anywhere',
      { startsAnywhere: true, rates: [1, 2, 4] },
      { seekBack: true, drag: false, rates: [1, 2, 4] },
    ],
    ['a file', { way: 'file' }, { seekBack: true, drag: true, rates: RATES }],
  ] as const)('says it of %s', async (_, hub: ClipHubOptions, allows) => {
    const view = await clipView({ hub })
    expect(view.of('info')[0]).toMatchObject(allows)
  })

  it('has none of it on an older hub: nobody knows', async () => {
    const view = await clipView({ hub: { isOlder: true } })
    const [info] = view.of('info')
    expect([info?.seekBack, info?.drag, info?.rates]).toEqual([undefined, undefined, undefined])
  })

  it('names what is missing of the clip', async () => {
    const view = await clipView()
    view.clips.newest.knows({ incomplete: 'stream-short' })
    await view.plays(40)
    expect(view.of('info').at(-1)?.incomplete).toBe('stream-short')
  })
})

describe('what a clip does not allow is refused here, and it plays on', () => {
  it('a drag, from the first one on', async () => {
    const view = await clipView()
    const sent = view.commands().length
    view.session.clip.scrubStart()
    view.session.clip.scrubTo(5_000)
    view.frame()
    await view.plays(300)
    expect(view.commands()).toHaveLength(sent)
    expect(refused(view)).toEqual(['scrubStart command-unsupported'])
    expect(state(view)).toBe('playing')
  })

  it.each([
    'seek',
    'scrubCommit',
  ] as const)('but not a %s far behind the picture: only the hub knows what it kept', async (command) => {
    const view = await clipView(from(10_000))
    const before = at(view)
    view.session.clip[command](1_000)
    await view.plays(1_000)
    expect(view.last(command).atMs).toBe(1_000)
    expect(refused(view)).toEqual([`${command} command-unsupported`])
    expect(at(view) - before).toBeGreaterThan(600)
    expect(state(view)).toBe('playing')
  })

  it.each([
    [1_000, 1_500, false],
    [2_000, 3_500, false],
    [4_000, 5_500, false],
    [4_000, 5_500, true],
  ])('nor what the hub still has: keyframes each %i ms, %i ms back, standing: %s', async (gopMs, backMs, stood) => {
    const view = await clipView({ ...from(8_000), hub: { gopMs } })
    // Until just before the hub hands over the next keyframe, which is what makes it let go.
    while (at(view) < 13_700) await view.plays(40)
    if (stood) view.session.clip.pause()
    await view.plays(40)
    const to = at(view) - backMs
    view.session.clip.seek(to)
    await view.plays(400)
    expect(refused(view)).toEqual([])
    expect(at(view)).toBeGreaterThanOrEqual(to - 40)
    expect(at(view)).toBeLessThan(to + 500)
    expect(state(view)).toBe('playing')
  })

  it('what the hub let go is refused by the hub, once, and it stands or plays as before', async () => {
    const view = await clipView({ ...from(8_000), hub: { gopMs: 4_000 } })
    // The next keyframe has left.
    while (at(view) < 14_500) await view.plays(40)
    view.session.clip.pause()
    await view.plays(40)
    const stood = at(view)
    view.session.clip.seek(stood - 5_500)
    await view.plays(1_000)
    expect(refused(view)).toEqual(['seek command-unsupported'])
    expect([state(view), at(view)]).toEqual(['paused', stood])
    view.session.clip.resume()
    await view.plays(1_000)
    expect(state(view)).toBe('playing')
    expect(at(view)).toBeGreaterThan(stood)
  })

  it('a position after its end, when it cannot begin again', async () => {
    const view = await clipView({ hub: { durationMs: 2_000 } })
    await view.plays(2_500)
    const sent = view.commands().length
    view.session.clip.seek(500)
    await view.plays(200)
    expect(view.commands()).toHaveLength(sent)
    expect(refused(view)).toEqual(['seek command-unsupported'])
    expect(state(view)).toBe('ended')
  })
})

describe('a clip that can begin anywhere', () => {
  const hub = { startsAnywhere: true } as const

  it('goes far back, and far on', async () => {
    const view = await clipView({ ...from(10_000), hub })
    view.session.clip.seek(1_000)
    await view.plays(700)
    expect(at(view)).toBeGreaterThanOrEqual(1_000)
    expect(at(view)).toBeLessThan(2_000)
    view.session.clip.seek(16_000)
    await view.plays(700)
    expect(at(view)).toBeGreaterThanOrEqual(16_000)
    expect(state(view)).toBe('playing')
    expect(refused(view)).toEqual([])
  })

  it('goes back while it stands, and plays: the hub hears of it at once', async () => {
    const view = await clipView({ ...from(10_000), hub })
    view.session.clip.pause()
    await view.plays(200)
    view.session.clip.seek(1_000)
    await view.plays(0)
    expect(view.last('resume').cmd).toBeGreaterThan(view.last('seek').cmd ?? 0)
    await view.plays(1_000)
    expect(state(view)).toBe('playing')
    expect(at(view)).toBeLessThan(2_500)
  })

  it('is played again from its start after its end', async () => {
    const view = await clipView({ hub: { ...hub, durationMs: 2_000 } })
    await view.plays(2_500)
    expect(state(view)).toBe('ended')
    view.session.clip.seek(0)
    await view.plays(800)
    expect(state(view)).toBe('playing')
    expect(refused(view)).toEqual([])
  })
})

describe('the speed that counts is the one there is', () => {
  const hub = { rates: [1, 2] } as const

  it('is told when it changes', async () => {
    const view = await clipView()
    expect(rates(view)).toEqual([])
    view.session.clip.setRate(2)
    await view.plays(500)
    expect(rates(view)).toEqual([2])
    view.session.clip.setRate(1)
    await view.plays(500)
    expect(rates(view)).toEqual([2, 1])
  })

  it.each([false, true])('a faster one is the fastest, on an older hub: %s', async (isOlder) => {
    const view = await clipView({ hub: { ...hub, isOlder } })
    view.session.clip.setRate(8)
    await view.plays(500)
    expect(rates(view)).toEqual([2])
    const before = at(view)
    await view.plays(1_000)
    expect(at(view) - before).toBeGreaterThan(1_600)
    expect(at(view) - before).toBeLessThan(2_400)
    // What was asked is not asked again with the next position.
    const asked = view.commands().filter(({ t }) => t === 'setRate').length
    view.session.clip.seek(at(view) + 6_000)
    await view.plays(300)
    expect(view.commands().filter(({ t }) => t === 'setRate')).toHaveLength(asked)
    expect(refused(view)).toEqual([])
  })

  it.each([
    false,
    true,
  ])('is told also when nothing changes, on an older hub: %s', async (isOlder) => {
    const view = await clipView({ hub: { ...hub, isOlder } })
    view.session.clip.setRate(2)
    await view.plays(500)
    view.session.clip.setRate(8)
    await view.plays(500)
    expect(rates(view)).toEqual([2, 2])
    expect(state(view)).toBe('playing')
  })

  it('one that is no speed is refused as before', async () => {
    const view = await clipView({ hub })
    view.session.clip.setRate(0)
    view.session.clip.setRate(-1)
    expect(refused(view)).toEqual(['setRate bad-request', 'setRate command-unsupported'])
  })
})

describe('a codec the hub asks about', () => {
  it('costs one dial: the second open names the same, on the same connection, at once', async () => {
    const start = { kind: 'clip', ...CLIP, camera: 77, offsetMs: 4_000 } as const
    const view = await clipView({ start, quality: 'high', hub: { asksCodec: true, openMs: 3_000 } })
    await view.plays(2_000 + UNASKED_KEPT_MS - 100)
    const [first, second, ...rest] = view.clipOpens()
    expect(rest).toEqual([])
    expect(second).toMatchObject({ camera: 77, profile: 'high', start: first?.start })
    expect(view.hub.sockets).toHaveLength(1)
    expect(view.clips.dials).toBe(1)
    expect(state(view)).toBe('playing')
  })
})
