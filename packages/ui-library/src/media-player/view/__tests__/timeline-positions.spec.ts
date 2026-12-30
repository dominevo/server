/** Every moment that goes to the hub is a whole number, and finds the picture that is on the screen. */
import { PageMessageSchema } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOON, PICTURE_MS, type RecordedRig, recordedRig, recordedView } from './recorded-rig'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const FRACTION = 0.4
const momentsOf = (view: RecordedRig): readonly number[] =>
  view.hub.sockets.flatMap(({ heard }) =>
    heard.flatMap((one) => {
      expect(PageMessageSchema.safeParse(one).success).toBe(true)
      if (one.t === 'open') return one.start.kind === 'recorded' ? [one.start.atMs] : []
      return 'atMs' in one ? [one.atMs] : []
    }),
  )

/** Plays at 1.5 times, where the pictures lie 26.7 ms apart, and has drawn the second. */
async function fastView(): Promise<{ readonly view: RecordedRig; readonly second: number }> {
  const view = await recordedView()
  view.session.timeline.setRate(1.5)
  await flush()
  const { cmd } = view.last('seek')
  view.hubStream().plays(NOON, { cmd, rate: 1.5, burst: 0, follow: 6 })
  await view.shows()
  view.screen.draw(view.screen.video.currentTime + PICTURE_MS / 1_000)
  await flush()
  return { view, second: NOON + PICTURE_MS }
}

/** The hub takes the last picture that is not after the position. */
const finds = (atMs: number | undefined): number =>
  Math.floor(((atMs ?? 0) - NOON) / PICTURE_MS) * PICTURE_MS + NOON

describe('a moment for the hub', () => {
  it('is whole for every command a person can point with', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.seek(NOON + FRACTION)
    timeline.warm(NOON + FRACTION)
    timeline.scrubStart()
    timeline.scrubTo(NOON + FRACTION)
    view.frame()
    timeline.scrubCommit(NOON + FRACTION)
    await flush()
    expect(momentsOf(view)).toEqual([NOON, NOON, NOON, NOON, NOON])
  })

  it('is whole where a view starts', async () => {
    const view = recordedRig({ start: { kind: 'recorded', atMs: NOON + FRACTION } })
    view.session.start()
    await view.shows()
    expect(momentsOf(view)).toEqual([NOON])
  })

  it('finds the picture on the screen again at 1.5 times, for `resume` and `step`', async () => {
    const { view, second } = await fastView()
    const { timeline } = view.session
    timeline.pause()
    timeline.resume()
    await flush()
    expect(finds(view.last('seek').atMs)).toBe(second)
    timeline.step(1)
    await flush()
    expect(finds(view.last('seek').atMs)).toBe(second)
    for (const atMs of momentsOf(view)) expect(Number.isInteger(atMs)).toBe(true)
  })

  it('finds it again on a new connection', async () => {
    const { view, second } = await fastView()
    view.hub.last().drop(1006)
    await flush(500)
    const start = view.opens().at(-1)?.start
    expect(start?.kind).toBe('recorded')
    expect(finds(start?.kind === 'recorded' ? start.atMs : undefined)).toBe(second)
    // More than the moment itself, which was rounded: it may be the end of the picture before it.
    expect(start?.kind === 'recorded' ? start.atMs : 0).toBeGreaterThan(view.shown() ?? Infinity)
  })
})
