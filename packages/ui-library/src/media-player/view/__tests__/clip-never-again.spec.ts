/** To open a clip may wake a camera on a battery. Whatever ends one, only the page opens it again. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIP, type ClipRig, clipRig, clipView } from './clip-hub'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

type Does = (view: ClipRig) => void
const LONG_MS = 180_000

const ENDS: readonly (readonly [string, string, Does])[] = [
  ['the provider stops', 'source-lost', ({ clips }) => clips.newest.ends('source-lost')],
  ['the hub cannot go on', 'failed', ({ clips }) => clips.newest.ends('failed')],
  ['the hub closes it', 'failed', ({ clips }) => clips.newest.ends('closed')],
  ['the line is cut', 'connection-lost', ({ hub }) => hub.last().drop(1006)],
  ['the hub restarts', 'connection-lost', ({ hub }) => hub.last().drop(1012)],
  [
    'the decoder breaks',
    'buffer-error',
    ({ screen }) => {
      Object.defineProperty(screen.video, 'error', { configurable: true, value: { code: 3 } })
      screen.video.dispatchEvent(new Event('error'))
    },
  ],
  [
    'the page is away for long',
    'connection-lost',
    ({ session, link }) => {
      session.hidden()
      link.hidden(false)
    },
  ],
]

describe('it ends, says why and where it stood, and is not asked for again', () => {
  it.each(ENDS)('when %s', async (_, reason, does) => {
    const view = await clipView({ start: { kind: 'clip', ...CLIP, offsetMs: 6_000 } })
    does(view)
    await flush(LONG_MS)
    view.session.visible()
    view.link.visible()
    view.session.tryNow()
    view.session.reconnect(false)
    view.session.reconnect(true)
    view.link.moveTo('https://other.example')
    await flush(LONG_MS)
    const [over, ...more] = view.of('over')
    expect(more).toEqual([])
    expect(over).toMatchObject({ reason, isFinal: false })
    expect(over?.offsetMs).toBeGreaterThan(6_300)
    expect(over?.offsetMs).toBeLessThan(7_100)
    expect(view.clips.dials).toBe(1)
    expect(view.opens()).toHaveLength(1)
    const said = view.events.state.mock.calls.at(-1)?.[0]
    expect(said).toEqual({ state: 'error', reason, isFinal: false })
    // The page does, from there.
    view.session.clip.open({ ...CLIP, offsetMs: over?.offsetMs ?? 0 })
    await view.plays(1_000)
    expect(view.clips.dials).toBe(2)
  })
})

it('stands for good when it should play: over after 20 s, for the hub gives up first', async () => {
  const view = await clipView()
  view.clips.newest.way?.close()
  await view.plays(18_000)
  expect(view.clipStates().at(-1)).toBe('loading')
  expect(view.of('over')).toEqual([])
  await view.plays(6_000)
  expect(view.of('over')).toMatchObject([{ reason: 'frozen' }])
  await flush(LONG_MS)
  expect(view.clips.dials).toBe(1)
})

it('goes on through a short absence and through a new address of the hub', async () => {
  const view = await clipView()
  view.session.hidden()
  view.link.hidden(false)
  await flush(1_000)
  view.link.visible()
  view.session.visible()
  view.link.moveTo('https://other.example')
  await view.plays(2_000)
  expect(view.of('over')).toEqual([])
  expect(view.clipStates().at(-1)).toBe('playing')
  expect(view.clips.dials).toBe(1)
})

it('ends when the right to it is gone, and its picture goes', async () => {
  const view = await clipView()
  view.clips.mayWatch = false
  view.session.clip.pause()
  await flush(LONG_MS)
  expect(view.of('over')).toMatchObject([{ reason: 'not-found', isFinal: true }])
  expect(view.events.denied).toHaveBeenCalledTimes(1)
  expect(view.clips.dials).toBe(1)
})

it('takes no command once it is over', async () => {
  const view = await clipView()
  view.clips.newest.ends('source-lost')
  await flush()
  view.session.clip.resume()
  view.session.clip.seek(3_000)
  await flush(LONG_MS)
  expect(view.of('refused')).toMatchObject([
    { command: 'resume', reason: 'no-clip' },
    { command: 'seek', reason: 'no-clip' },
  ])
  expect(view.clips.dials).toBe(1)
})

describe('a clip that is given up while it opens', () => {
  const opening = { hub: { openMs: 30_000 }, start: { kind: 'clip', ...CLIP } } as const
  const closes = (view: ClipRig): number => view.commands().filter(({ t }) => t === 'close').length

  it.each<readonly [string, Does]>([
    ['for the live picture', ({ session }) => session.timeline.goLive()],
    ['for a recording', ({ session }) => session.timeline.seek(5)],
    ['for another clip', ({ session }) => session.clip.open({ ...CLIP, clipId: 'other' })],
    ['with the view', ({ session }) => session.close()],
  ])('%s is given back at once', async (_, does) => {
    const view = await clipView(opening)
    expect(closes(view)).toBe(0)
    does(view)
    await flush()
    expect(closes(view)).toBe(1)
  })

  it('before the hub was asked, is never asked for', async () => {
    const view = clipRig({
      ...opening,
      mint: () => new Promise((done) => setTimeout(() => done({ ok: true, ticket: 't' }), 500)),
    })
    view.session.start()
    await flush(100)
    view.session.timeline.goLive()
    await view.plays(2_000)
    expect(view.clips.dials).toBe(0)
    expect(view.opens().map(({ start }) => start.kind)).toEqual(['live'])
  })

  it('holds its place until the provider is done: a third one is told so', async () => {
    const view = await clipView(opening)
    view.session.clip.open({ ...CLIP, clipId: 'second' })
    await flush(100)
    view.session.clip.open({ ...CLIP, clipId: 'third' })
    await flush(100)
    expect(view.of('over').map(({ reason }) => reason)).toEqual(['left', 'left', 'busy'])
    await flush(31_000)
    expect(view.clips.held).toBe(0)
  })
})
