/** What was under way at the camera when a clip took its place, and what was drawn on either side. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIP, type ClipRig, type ClipRigOptions, clipRig, clipView, NOON } from './clip-hub'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const MINUTE_MS = 60_000
const kinds = (view: ClipRig): readonly string[] => view.opens().map(({ start }) => start.kind)

async function recording(options: ClipRigOptions = {}): Promise<ClipRig> {
  const view = clipRig({ start: { kind: 'recorded', atMs: NOON }, ...options })
  view.session.start()
  await view.plays(200)
  return view
}

describe('what was asked of the camera before a clip is over with it', () => {
  it('the live picture, which never came: it can be asked for after the clip', async () => {
    const view = await recording()
    view.session.timeline.goLive()
    await view.plays(100)
    view.session.clip.open(CLIP)
    await view.plays(1_000)
    view.session.timeline.goLive()
    await view.plays(500)
    expect(kinds(view)).toEqual(['recorded', 'clip', 'live'])
    expect(view.events.state.mock.calls.at(-1)?.[0]).toEqual({ state: 'playing' })
    expect(view.states().at(-1)).toBe('live')
  })

  it('a drag that nobody ended: the next one is followed', async () => {
    const view = await recording()
    const { timeline } = view.session
    timeline.scrubStart('before')
    timeline.scrubTo(NOON + 5_000)
    view.session.clip.open(CLIP)
    await view.plays(1_000)
    timeline.scrubStart('after')
    timeline.scrubTo(NOON + MINUTE_MS)
    await view.plays(300)
    expect(view.opens().at(-1)?.start).toEqual({ kind: 'recorded', atMs: NOON + MINUTE_MS })
    expect(view.last('scrubStart').dragId).toBe('after')
  })
})

describe('a picture of one that comes late says nothing of the other', () => {
  it('of a clip, when the view is on its way to a recording', async () => {
    const view = await clipView()
    view.session.timeline.seek(NOON + MINUTE_MS)
    // It was handed to the browser before.
    view.screen.draw()
    expect(view.session.shownCapturedAtMs).toBeNull()
    view.session.timeline.pause()
    expect(view.told('position')).toEqual([])
    await view.plays(500)
    expect(view.told('position').map(({ atMs }) => atMs)).toEqual([NOON + MINUTE_MS])
    expect(view.session.shownCapturedAtMs).toBe(NOON + MINUTE_MS)
  })

  it('of a recording from before the clip: after it, that is not where the view is', async () => {
    const view = await recording()
    // One that was drawn, and not told: four a second are.
    view.screen.video.currentTime += 0.04
    view.screen.draw()
    view.session.clip.open(CLIP)
    await view.plays(1_000)
    const before = view.told('position').length
    view.session.timeline.seek(NOON + MINUTE_MS)
    view.session.timeline.pause()
    expect(view.told('position')).toHaveLength(before)
  })

  it('of a recording, when a clip is being opened', async () => {
    const view = await recording({ hub: { openMs: 5_000 } })
    view.session.clip.open(CLIP)
    view.screen.draw()
    await view.plays(200)
    view.screen.draw()
    view.session.clip.pause()
    expect(view.of('position')).toEqual([])
    await view.plays(6_000)
    expect(view.of('position').map(({ offsetMs }) => offsetMs)).toEqual([0])
  })

  it('but a recording whose stream is lost goes on from the picture that was drawn since', async () => {
    const view = await recording()
    const last = view.told('position').at(-1)?.atMs ?? 0
    view.hub.last().drop(1006)
    view.screen.video.currentTime += 0.04
    view.screen.draw()
    view.session.timeline.pause()
    expect(view.told('position').at(-1)?.atMs).toBeGreaterThan(last)
  })
})
