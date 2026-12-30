/** Back to live over a picture that never stopped, and with the answer to an older `goLive` on its way. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveView, NOON, type RecordedRig, recordedView } from './recorded-rig'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const MINUTE = 60_000
/** Of the live run that answers this command. */
const goesLive = (view: RecordedRig, cmd: number | undefined): void =>
  view.hubStream().plays(5_000, { source: 'live', state: 'live', burst: 0, ...{ cmd } })
/** The camera goes on, and each picture is drawn. */
const runs = async (view: RecordedRig, ms: number): Promise<void> => {
  for (let left = ms; left > 0; left -= 400) {
    view.hubStream().follows(10)
    await flush(400)
    view.screen.draw(view.screen.video.currentTime + 0.4)
  }
}
const goLiveCmds = (view: RecordedRig): readonly (number | undefined)[] =>
  view.commands().flatMap((one) => (one.t === 'goLive' ? [one.cmd] : []))
const refuses = async (view: RecordedRig, command: 'seek' | 'setProfile'): Promise<void> => {
  const { stream } = view.hubStream()
  const reason = command === 'seek' ? 'source-unavailable' : 'command-unsupported'
  const numbered = command === 'seek' ? { cmd: view.last('seek').cmd } : {}
  view.hubStream().say({ t: 'refused', stream, command, reason, fallback: false, ...numbered })
  await flush()
}

describe('back to live before the recording came', () => {
  it.each([
    'a drag',
    'a seek',
  ])('after %s, again and again: the hub says it only once', async (how) => {
    const view = await liveView()
    const { timeline } = view.session
    const { stream } = view.hubStream()
    for (const round of [1, 2, 3]) {
      if (how === 'a drag') timeline.scrubStart()
      else timeline.seek(NOON)
      timeline.goLive()
      await flush()
      if (round === 1) view.hubStream().say({ t: 'state', stream, state: 'live' })
      await runs(view, 2_000)
      expect(view.states().at(-1)).toBe('live')
    }
    expect(view.opens()).toHaveLength(1)
    expect(goLiveCmds(view)).toHaveLength(3)
  })

  it('waits for another live run when the recording came first after all', async () => {
    const view = await liveView()
    const { timeline } = view.session
    timeline.seek(NOON)
    timeline.goLive()
    await flush()
    view.hubStream().plays(NOON, { cmd: view.last('seek').cmd })
    await view.shows()
    // What is left of the live picture before it says nothing of the one to come.
    expect(view.states().at(-1)).toBe('loading')
    goesLive(view, view.last('goLive').cmd)
    await runs(view, 1_000)
    expect(view.states().at(-1)).toBe('live')
    expect(goLiveCmds(view)).toHaveLength(1)
  })

  it('asks for it when a refused position left an older one that the hub still goes to', async () => {
    const view = await liveView()
    const { timeline } = view.session
    timeline.seek(NOON)
    const { hub } = view
    await flush()
    const older = view.last('seek').cmd
    timeline.seek(NOON + MINUTE)
    await flush()
    await refuses(view, 'seek')
    expect(view.states().at(-1)).toBe('live')
    view.hubStream().plays(NOON, { cmd: older })
    await view.shows()
    expect(view.states().at(-1)).toBe('loading')
    goesLive(view, view.last('goLive').cmd)
    await runs(view, 1_000)
    expect(view.states().at(-1)).toBe('live')
    expect(hub.sockets).toHaveLength(1)
  })
})

describe('the live run of an older `goLive`', () => {
  it('is the picture the next one asked for: the hub sends no other', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.goLive()
    await flush()
    const first = view.last('goLive').cmd
    timeline.seek(NOON + MINUTE)
    timeline.goLive()
    await flush()
    goesLive(view, first)
    await view.shows()
    await runs(view, 40_000)
    expect(view.states().at(-1)).toBe('live')
    expect(view.shown()).toBeLessThan(NOON)
    expect(view.opens()).toHaveLength(1)
  })

  it('is on the screen when the position that was asked for after it is refused', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.goLive()
    await flush()
    const first = view.last('goLive').cmd
    timeline.seek(NOON + MINUTE)
    await flush()
    goesLive(view, first)
    await refuses(view, 'seek')
    await view.shows()
    await runs(view, 40_000)
    expect(view.states().at(-1)).toBe('live')
    expect(view.shown()).toBeLessThan(NOON)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
  })
})

describe('a quality chosen on the way back to live', () => {
  it('is asked for once the live picture is there, and not before', async () => {
    const view = await recordedView()
    view.session.timeline.goLive()
    await flush()
    view.session.setQuality('high')
    await flush()
    expect(view.commands().filter(({ t }) => t === 'setProfile')).toEqual([])
    goesLive(view, view.last('goLive').cmd)
    await view.shows()
    await flush(1_000)
    expect(view.opens().map(({ profile }) => profile)).toEqual(['low', 'high'])
  })

  it('is asked of the recording when the way is refused', async () => {
    const view = await recordedView()
    view.session.timeline.goLive()
    await flush()
    view.session.setQuality('high')
    await flush()
    const { stream } = view.hubStream()
    const { cmd } = view.last('goLive')
    const refused = { command: 'goLive', reason: 'busy', fallback: false, cmd } as const
    view.hubStream().say({ t: 'refused', stream, ...refused })
    await flush()
    expect(view.last('setProfile').profile).toBe('high')
    expect(view.opens()).toHaveLength(1)
  })
})
