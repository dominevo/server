/** What a person does in a clip, and what becomes of it when this clip cannot do that. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIP, type ClipRig, clipView } from './clip-hub'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const state = (view: ClipRig): unknown => view.clipStates().at(-1)
const refused = (view: ClipRig): readonly string[] =>
  view.of('refused').map(({ command, reason }) => `${command} ${reason}`)
const at = (view: ClipRig): number => view.offset() ?? Number.NaN

/** It plays on at normal speed: no picture is left out or shown again. */
async function goesOn(view: ClipRig): Promise<void> {
  const before = at(view)
  await view.plays(1_000)
  expect(state(view)).toBe('playing')
  expect(at(view) - before).toBeGreaterThan(600)
  expect(at(view) - before).toBeLessThan(1_300)
}

describe.each(['stream', 'file'] as const)('a clip that is a %s', (way) => {
  const hub = { way }

  it('stands, and goes on from the picture on the screen', async () => {
    const view = await clipView({ hub })
    view.session.clip.pause()
    await view.plays(3_000)
    const stood = at(view)
    expect(state(view)).toBe('paused')
    view.session.clip.resume()
    await view.plays(200)
    expect(at(view)).toBeLessThan(stood + 400)
    await goesOn(view)
    expect(refused(view)).toEqual([])
  })

  it('goes to a position ahead, and plays there', async () => {
    const view = await clipView({ hub })
    view.session.clip.seek(12_000)
    await view.plays(600)
    expect(at(view)).toBeGreaterThanOrEqual(12_000)
    expect(at(view)).toBeLessThan(13_000)
    await goesOn(view)
  })

  it('plays faster', async () => {
    const view = await clipView({ hub })
    view.session.clip.setRate(2)
    await view.plays(500)
    const before = at(view)
    await view.plays(1_000)
    expect(at(view) - before).toBeGreaterThan(1_600)
    expect(refused(view)).toEqual([])
  })

  it('goes one picture on', async () => {
    const view = await clipView({ hub })
    view.session.clip.pause()
    await view.plays(200)
    const stood = at(view)
    view.session.clip.step(1, 'one')
    await view.plays(300)
    expect(at(view)).toBe(stood + 40)
    expect(view.of('step')).toEqual([{ kind: 'step', stepId: 'one', isDrawn: true }])
  })

  it('ends after its last picture, and stays open', async () => {
    const view = await clipView({ hub: { way, durationMs: 3_000 } })
    await view.plays(4_000)
    expect(at(view)).toBe(2_960)
    expect(state(view)).toBe('ended')
    expect(view.of('over')).toEqual([])
    expect(view.openStreams()).toHaveLength(1)
  })

  it('that was paused in its last seconds plays the rest', async () => {
    const view = await clipView({ hub: { way, durationMs: 2_400 } })
    view.session.clip.pause()
    await view.plays(3_000)
    expect(state(view)).toBe('paused')
    view.session.clip.resume()
    await view.plays(400)
    expect(state(view)).toBe('playing')
    await view.plays(2_500)
    expect(at(view)).toBe(2_360)
    expect(state(view)).toBe('ended')
    expect(refused(view)).toEqual([])
  })

  it('is never asked for another quality, whatever is chosen and however large it is drawn', async () => {
    let size = { width: 393, height: 221 }
    const view = await clipView({ hub, quality: 'auto', viewSize: () => size })
    view.session.setQuality('high')
    await view.plays(1_000)
    size = { width: 1_600, height: 900 }
    view.session.setQuality('auto')
    view.session.timeline.warm(5)
    await view.plays(4_000)
    const said = view.commands().map(({ t }) => t)
    expect(said).not.toContain('setProfile')
    expect(said).not.toContain('warm')
    expect(said).not.toContain('setView')
    expect(view.opens()).toHaveLength(1)
    expect(view.opens()[0]?.view).toBeUndefined()
    expect(state(view)).toBe('playing')
  })

  it('asks for its sound once it is unmuted', async () => {
    const view = await clipView({ hub: { way, hasSound: true }, isMuted: true })
    expect(view.commands().filter(({ t }) => t === 'setAudio')).toEqual([])
    view.session.setMuted(false)
    await flush()
    expect(view.last('setAudio').on).toBe(true)
    await goesOn(view)
  })
})

describe('a clip that is one file', () => {
  const hub = { way: 'file' } as const

  it('goes back, by a position and by a picture', async () => {
    const view = await clipView({ hub, start: { kind: 'clip', ...CLIP, offsetMs: 10_000 } })
    view.session.clip.seek(2_000)
    await view.plays(500)
    expect(at(view)).toBeLessThan(2_600)
    view.session.clip.pause()
    await view.plays(100)
    const stood = at(view)
    view.session.clip.step(-1)
    await view.plays(300)
    expect(at(view)).toBe(stood - 40)
    expect(refused(view)).toEqual([])
  })

  it('is dragged, and plays from where the finger leaves it', async () => {
    const view = await clipView({ hub })
    const { clip } = view.session
    clip.scrubStart('d')
    clip.scrubTo(9_000)
    view.frame()
    await view.plays(200)
    expect(at(view)).toBe(9_000)
    expect(state(view)).toBe('paused')
    expect(view.of('scrub-drawn')).toEqual([{ kind: 'scrub-drawn', dragId: 'd' }])
    clip.scrubCommit(6_000, 'd')
    await view.plays(400)
    expect(at(view)).toBeLessThan(6_600)
    await goesOn(view)
  })

  it('is played again after its end, on the same stream', async () => {
    const view = await clipView({ hub: { way: 'file', durationMs: 2_000 } })
    await view.plays(2_500)
    expect(state(view)).toBe('ended')
    view.session.clip.seek(0)
    await view.plays(1_000)
    expect(state(view)).toBe('playing')
    expect(view.clips.dials).toBe(1)
  })
})

describe('what a streamed clip cannot do is told, and it goes on as if nothing had been asked', () => {
  const far = { start: { kind: 'clip', ...CLIP, offsetMs: 10_000 } } as const

  it('a position further back than the hub keeps', async () => {
    const view = await clipView(far)
    view.session.clip.seek(1_000)
    await view.plays(100)
    expect(refused(view)).toEqual(['seek command-unsupported'])
    expect(at(view)).toBeGreaterThan(10_000)
    await goesOn(view)
    expect(view.of('over')).toEqual([])
  })

  it('the same while it stands: it stands on, where it was', async () => {
    const view = await clipView(far)
    view.session.clip.pause()
    await view.plays(100)
    const stood = at(view)
    view.session.clip.seek(1_000)
    await view.plays(1_000)
    expect(refused(view)).toEqual(['seek command-unsupported'])
    expect(state(view)).toBe('paused')
    expect(at(view)).toBe(stood)
    view.session.clip.resume()
    await view.plays(300)
    // The hub was not told to go on before it had said no: it would have thrown away what is next here.
    expect(at(view)).toBeLessThan(stood + 600)
    await goesOn(view)
  })

  it('a drag: once, and the finger is not answered again', async () => {
    const view = await clipView()
    const { clip } = view.session
    clip.scrubStart()
    clip.scrubTo(5_000)
    clip.scrubTo(6_000)
    view.frame()
    await view.plays(200)
    expect(refused(view)).toEqual(['scrubStart command-unsupported'])
    await goesOn(view)
    const sent = view.commands().length
    clip.scrubStart()
    clip.scrubTo(7_000)
    view.frame()
    await view.plays(200)
    expect(view.commands()).toHaveLength(sent)
    expect(refused(view)).toHaveLength(2)
    // The release is a position like any other.
    clip.scrubCommit(9_000)
    await view.plays(500)
    expect(at(view)).toBeGreaterThanOrEqual(9_000)
  })

  it('a drag that began while it opened: it plays from where it was to begin', async () => {
    const view = await clipView({ ...far, hub: { openMs: 3_000 } })
    view.session.clip.scrubStart()
    view.session.clip.scrubTo(14_000)
    view.frame()
    await view.plays(4_000)
    expect(refused(view)).toEqual(['scrubStart command-unsupported'])
    expect(at(view)).toBeGreaterThanOrEqual(10_000)
    expect(at(view)).toBeLessThan(13_000)
    await goesOn(view)
  })

  it.each([false, true])('a picture back, when it stood before: %s', async (stood) => {
    const view = await clipView()
    if (stood) view.session.clip.pause()
    await view.plays(300)
    view.session.clip.step(-1, 's')
    await view.plays(500)
    expect(refused(view)).toEqual(['step command-unsupported'])
    expect(view.of('step')).toEqual([{ kind: 'step', stepId: 's', isDrawn: false }])
    if (stood) expect(state(view)).toBe('paused')
    else await goesOn(view)
    // Known by now: it does not even stop for it.
    const sent = view.commands().length
    view.session.clip.step(-1, 't')
    await flush()
    expect(view.commands()).toHaveLength(sent)
    expect(view.of('step').at(-1)).toEqual({ kind: 'step', stepId: 't', isDrawn: false })
  })

  it('anything after its end but a pause', async () => {
    const view = await clipView({ hub: { durationMs: 2_000 } })
    await view.plays(2_500)
    expect(state(view)).toBe('ended')
    const { clip } = view.session
    const asks: readonly (readonly [string, () => void])[] = [
      ['seek', () => clip.seek(500)],
      ['resume', () => clip.resume()],
      ['step', () => clip.step(1)],
      ['scrubStart', () => clip.scrubStart()],
    ]
    for (const [name, ask] of asks) {
      const before = refused(view).length
      ask()
      await view.plays(500)
      expect(refused(view).slice(before)).toEqual([`${name} command-unsupported`])
      expect(state(view)).toBe('ended')
    }
    expect(view.clips.dials).toBe(1)
    expect(view.of('over')).toEqual([])
  })

  it('a speed once the hub has sent all of it: the rest plays as it was', async () => {
    const view = await clipView({ hub: { durationMs: 2_600 } })
    view.session.clip.setRate(4)
    await view.plays(200)
    expect(refused(view)).toEqual(['setRate command-unsupported'])
    await view.plays(2_500)
    expect(state(view)).toBe('ended')
    expect(at(view)).toBe(2_560)
  })

  it.each([
    ['while the hub still looks for one ahead', 800, 20, 200],
    ['that crosses the picture of one ahead on the wire', 90, 100, 120],
  ])('a position back, %s: it goes to the one ahead', async (_, jumpMs, roundTripMs, gapMs) => {
    const view = await clipView({ ...far, hub: { jumpMs }, roundTripMs })
    view.session.clip.seek(16_000)
    await view.plays(gapMs)
    view.session.clip.seek(1_000)
    await view.plays(1_600)
    expect(refused(view)).toEqual(['seek command-unsupported'])
    expect(at(view)).toBeGreaterThanOrEqual(16_000)
    await goesOn(view)
  })
})

describe('a position back while the hub looks for one far ahead', () => {
  // It passes over ten seconds in a second: after half of it, what was here at first is gone.
  const view = (): Promise<ClipRig> =>
    clipView({ start: { kind: 'clip', ...CLIP, offsetMs: 4_000 }, hub: { jumpMs: 1_000 } })

  it.each([
    ['plays', false],
    ['stands', true],
  ])('is refused behind the newest keyframe, and it goes to the one ahead: it %s', async (_, stood) => {
    const made = await view()
    await made.plays(1_000)
    if (stood) made.session.clip.pause()
    await made.plays(100)
    const before = at(made)
    made.session.clip.seek(16_000)
    await made.plays(600)
    // It could have gone there from where it was.
    made.session.clip.seek(before + 500)
    await made.plays(1_500)
    expect(refused(made)).toEqual(['seek command-unsupported'])
    expect(at(made)).toBeGreaterThanOrEqual(16_000)
    await goesOn(made)
    expect(made.clips.dials).toBe(1)
  })

  it('and while it opens far in: it begins where it was to begin', async () => {
    const made = await clipView({
      start: { kind: 'clip', ...CLIP, offsetMs: 10_000 },
      hub: { jumpMs: 2_000 },
    })
    made.session.clip.seek(1_000)
    await made.plays(2_500)
    expect(refused(made)).toEqual(['seek command-unsupported'])
    expect(at(made)).toBeGreaterThanOrEqual(10_000)
    await goesOn(made)
    expect(made.clips.dials).toBe(1)
  })
})

it('without a clip a command is refused, and nothing is sent', async () => {
  const view = await clipView({ start: { kind: 'live' } })
  view.session.clip.pause()
  view.session.clip.step(1, 'x')
  await flush()
  expect(refused(view)).toEqual(['pause no-clip', 'step no-clip'])
  expect(view.of('step')).toEqual([{ kind: 'step', stepId: 'x', isDrawn: false }])
  expect(view.commands()).toEqual([])
})
