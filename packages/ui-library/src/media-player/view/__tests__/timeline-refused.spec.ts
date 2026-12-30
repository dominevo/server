/** After a no the view is where its picture is, nothing waits for another one, and every command works. */
import type { HubMessage } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NOON, PICTURE_MS, type RecordedRig, recordedRig, recordedView } from './recorded-rig'
import { accepts, flush, type Open, type RigOptions } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

type Refused = Extract<HubMessage, { t: 'refused' }>

const MINUTE = 60_000
/** Longer than a view waits for a first picture. */
const LONG_MS = 40_000
const refuses = async (
  view: RecordedRig,
  command: Refused['command'],
  cmd: number | undefined,
  reason: Refused['reason'] = 'source-unavailable',
): Promise<void> => {
  const { stream } = view.hubStream()
  const numbered = cmd === undefined ? {} : { cmd }
  view.hubStream().say({ t: 'refused', stream, command, reason, fallback: false, ...numbered })
  await flush()
}
const inAGap: RigOptions = {
  onOpen: (open, socket) => {
    accepts(open, socket, { recorded: true })
    socket.say({ t: 'gap', stream: open.stream, atMs: NOON, nextAtMs: null })
  },
}
const isAt = (atMs: number | undefined, moment: number): void => {
  expect(atMs).toBeGreaterThanOrEqual(moment)
  expect(atMs).toBeLessThanOrEqual(moment + PICTURE_MS)
}

describe('a refused position', () => {
  it('`resume` goes on from the picture on the screen', async () => {
    const view = await recordedView()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    await refuses(view, 'seek', view.last('seek').cmd)
    view.session.timeline.resume()
    await flush()
    isAt(view.last('seek').atMs, NOON)
  })

  it('a new connection opens at the picture on the screen', async () => {
    const view = await recordedView()
    view.session.timeline.seek(NOON + MINUTE)
    await flush()
    await refuses(view, 'seek', view.last('seek').cmd)
    view.hub.last().drop(1006)
    await flush(500)
    const start = view.opens().at(-1)?.start
    isAt(start?.kind === 'recorded' ? start.atMs : undefined, NOON)
  })

  it.each([
    'seek',
    'goLive',
  ] as const)('%s with no picture yet: nothing opens again', async (asked) => {
    const view = await recordedView(inAGap)
    if (asked === 'seek') view.session.timeline.seek(NOON + MINUTE)
    else view.session.timeline.goLive()
    await flush()
    await refuses(view, asked, view.last(asked).cmd)
    await flush(LONG_MS)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
    expect(view.states().at(-1)).toBe('paused')
  })

  it('a finger that rests in one gap is not told of it again, and nothing opens again', async () => {
    const view = await recordedView(inAGap)
    const { timeline } = view.session
    timeline.scrubStart()
    timeline.scrubTo(NOON + MINUTE)
    await flush()
    view.frame()
    await flush()
    const { stream } = view.hubStream()
    const { cmd } = view.last('scrubTo')
    view.hubStream().say({ t: 'gap', stream, atMs: NOON + MINUTE, nextAtMs: null, cmd })
    timeline.scrubTo(NOON + MINUTE + 1_000)
    view.frame()
    await flush(LONG_MS)
    expect(view.opens()).toHaveLength(1)
    expect(view.events.trouble).not.toHaveBeenCalled()
  })
})

describe('an opening that is refused for good', () => {
  const never: RigOptions = {
    onOpen: ({ stream }, socket) =>
      socket.say({
        ...{ t: 'refused', stream, command: 'open' },
        ...{ reason: 'codec-unsupported', fallback: false },
      }),
  }

  it.each([
    ['resume', (view: RecordedRig) => view.session.timeline.resume()],
    ['seek', (view: RecordedRig) => view.session.timeline.seek(NOON + MINUTE)],
    ['scrubCommit', (view: RecordedRig) => view.session.timeline.scrubCommit(NOON + MINUTE)],
    ['goLive', (view: RecordedRig) => view.session.timeline.goLive()],
  ] as const)('`%s` asks once more, and settles', async (_, asks) => {
    const view = await recordedView(never)
    expect(view.opens()).toHaveLength(1)
    asks(view)
    await flush(1_000)
    expect(view.opens()).toHaveLength(2)
    if (view.opens()[1]?.start.kind === 'recorded') expect(view.states().at(-1)).toBe('paused')
  })

  it('of the live picture is told, and another `goLive` tries again', async () => {
    const view = await recordedView(never)
    const { timeline } = view.session
    timeline.goLive()
    await flush(1_000)
    expect(view.told('refused').at(-1)).toEqual({
      ...{ kind: 'refused', command: 'goLive', reason: 'codec-unsupported' },
    })
    timeline.goLive()
    await flush(1_000)
    expect(view.opens()).toHaveLength(3)
    await flush(LONG_MS)
    expect(view.opens()).toHaveLength(3)
  })

  it('the commands that need a picture wait for none', async () => {
    const view = await recordedView(never)
    const { timeline } = view.session
    timeline.pause()
    timeline.setRate(2)
    timeline.step(1, 'one')
    await flush(1_000)
    expect(view.states().at(-1)).toBe('paused')
    expect(view.told('step')).toEqual([{ kind: 'step', stepId: 'one', isDrawn: false }])
  })
})

describe('a codec the hub was not told of, at the opening', () => {
  it('does not lose a position that was sent before that answer', async () => {
    const opens: Open[] = []
    const view = recordedRig({
      start: { kind: 'recorded', atMs: NOON },
      roundTripMs: 50,
      onOpen: (open, socket) => {
        opens.push(open)
        const { stream } = open
        if (opens.length > 1) {
          accepts(open, socket, { recorded: true })
          return view.hubStream().plays(open.start.kind === 'recorded' ? open.start.atMs : 0)
        }
        const refused = { command: 'open', reason: 'codec-unasked', fallback: false } as const
        return socket.say({ t: 'refused', stream, ...refused, codec: 'hvc1.1.6.L93.B0' })
      },
    })
    view.session.start()
    while (view.opens().length === 0) await flush(10)
    view.session.timeline.seek(NOON + MINUTE)
    for (let left = 10; left > 0; left -= 1) {
      await flush(100)
      view.screen.draw()
    }
    expect(opens.map(({ start }) => start).at(-1)).toEqual({
      kind: 'recorded',
      atMs: NOON + MINUTE,
    })
    expect(opens).toHaveLength(2)
    expect(view.states().at(-1)).toBe('playing')
  })
})

describe('a recording that cannot go on', () => {
  it.each(['resume', 'setRate'] as const)('is refused as `setRate`, also for %s', async (asked) => {
    const view = await recordedView()
    const { timeline } = view.session
    if (asked === 'setRate') timeline.setRate(2)
    else {
      timeline.step(1)
      await flush()
      const back = view.commands().findLast((one) => one.t === 'seek')
      view.hubStream().plays(NOON, { cmd: view.last('seek').cmd, isStill: true })
      view.hubStream().stands()
      await view.shows()
      expect(back).toBeDefined()
      timeline.resume()
    }
    await flush()
    const { cmd } = asked === 'setRate' ? view.last('seek') : view.last('resume')
    await refuses(view, asked === 'setRate' ? 'seek' : 'setRate', cmd)
    expect(view.states().at(-1)).toBe('paused')
    expect(view.told('refused').at(-1)?.command).toBe(asked)
  })
})
