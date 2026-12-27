/**
 * The judge of a session (planning#1368): asked for every `open` before anything is done with the
 * camera, and again for a command that takes a stream elsewhere. And every place it gave comes back.
 *
 * Disarm: the gate asked after the kind of start -> "whatever the stream starts in"; no `leave` in
 * `forget` -> "the place comes back"; a place given back by `close` alone -> "the opener still works";
 * a command judged by what the stream started in -> "is judged by what it shows".
 */
import type { PageMessage } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { HELLO_MAX_MS, OPENING_MAX_MS } from '../limits.js'
import type { LiveOpener } from '../live-source.js'
import { reachKindOfStart, reachOfCommand, type StreamGate } from '../stream-gate.js'
import { HOME, OPENED, openLive, SessionRig } from './fixtures/session-rig.js'
import { LOW, SyntheticCamera } from './fixtures/synthetic-camera.js'

type Start = Extract<PageMessage, { t: 'open' }>['start']
const STARTS: readonly Start[] = [
  { kind: 'live', intent: 'play' },
  { kind: 'recorded', atMs: 1_000 },
  { kind: 'clip', clipId: 'x', provider: 'p', offsetMs: 0 },
]

const refusing: StreamGate = {
  enter: () => ({
    ok: false,
    refusal: { reason: 'not-found', fallback: false },
    detail: 'not in the reach',
  }),
  mayPlay: () => false,
}

function gateWithPlaces(): { readonly gate: StreamGate; readonly leave: ReturnType<typeof vi.fn> } {
  const leave = vi.fn()
  return { leave, gate: { enter: () => ({ ok: true, leave }), mayPlay: () => true } }
}

describe('the right to a camera', () => {
  it.each(STARTS)('is asked whatever the stream starts in: %o', async (start) => {
    const opener: LiveOpener = { open: vi.fn(() => new Promise<never>(() => {})) }
    const rig = new SessionRig('web-socket', HOME, { gate: refusing, opener })
    rig.page.say({ ...openLive(1, 101), start })
    await rig.run(20)
    expect(rig.said('refused')).toEqual([
      { t: 'refused', stream: 1, command: 'open', reason: 'not-found', fallback: false },
    ])
    expect(opener.open).not.toHaveBeenCalled()
    expect(rig.lines('media stream refused')).toMatchObject([{ deviceId: 101 }])
  })

  it('names the question of each start', () => {
    expect(STARTS.map(reachKindOfStart)).toEqual(['live', 'recordings', 'clips'])
  })

  it('live alone does not open the recordings: a timeline command is refused, live goes on', async () => {
    const gate: StreamGate = {
      enter: () => ({ ok: true, leave: () => {} }),
      mayPlay: (_camera, kind) => kind === 'live',
    }
    const rig = new SessionRig('web-socket', HOME, { gate })
    await rig.open(1, 101, new SyntheticCamera(rig.clock, LOW, 5))
    rig.page.say({ t: 'pause', stream: 1 })
    await rig.run(20)
    expect(rig.said('refused')).toMatchObject([{ command: 'pause', reason: 'not-found' }])
    rig.page.say({ t: 'goLive', stream: 1 })
    await rig.run(20)
    expect(rig.said('refused').at(-1)).toMatchObject({ reason: 'command-unsupported' })
    expect(rig.said('ended')).toEqual([])
  })
})

describe('a command is judged by what the stream shows', () => {
  it('from a clip to live, and from there into the recordings', () => {
    const live = reachOfCommand('goLive', 'clips')
    expect(live).toEqual({ asks: 'live', shows: 'live' })
    expect(reachOfCommand('seek', 'clips')).toEqual({ asks: 'clips', shows: 'clips' })
    expect(reachOfCommand('seek', live.shows)).toEqual({ asks: 'recordings', shows: 'recordings' })
    expect(reachOfCommand('warm', live.shows)).toEqual({ asks: 'recordings', shows: 'live' })
    expect(reachOfCommand('setProfile', 'live')).toEqual({ asks: null, shows: 'live' })
  })
})

describe('the place comes back once', () => {
  it('when the page closes the stream, and when the connection ends', async () => {
    const { gate, leave } = gateWithPlaces()
    const rig = new SessionRig('web-socket', HOME, { gate })
    await rig.open(1, 101, new SyntheticCamera(rig.clock, LOW, 5))
    await rig.open(2, 102, new SyntheticCamera(rig.clock, LOW, 5))
    rig.page.say({ t: 'close', stream: 1 })
    await rig.run(20)
    expect(leave).toHaveBeenCalledTimes(1)
    rig.session.carrierLost('gone')
    rig.session.close('normal')
    expect(leave).toHaveBeenCalledTimes(2)
  })

  it('when the opener refuses, when a start is not served, and when the time is over', async () => {
    const { gate, leave } = gateWithPlaces()
    const rig = new SessionRig('web-socket', HOME, { gate })
    rig.page.say(openLive(1, 404))
    rig.page.say({ ...openLive(2, 101), start: { kind: 'recorded', atMs: 1 } })
    await rig.run(20)
    expect(leave).toHaveBeenCalledTimes(2)
  })

  it.each<readonly [string, (rig: SessionRig) => Promise<void> | void]>([
    [
      'the page closed the stream',
      (rig) => {
        rig.page.say({ t: 'close', stream: 1 })
        return rig.run(20)
      },
    ],
    ['the time was over', (rig) => rig.run(OPENING_MAX_MS + 100, 10)],
    ['the connection ended', (rig) => rig.session.carrierLost('gone')],
  ])('not while the opener still works, though %s', async (_what, over) => {
    const { gate, leave } = gateWithPlaces()
    const release = vi.fn()
    let answer = (): void => {}
    const opener: LiveOpener = {
      open: () =>
        new Promise((resolve) => {
          answer = () => resolve({ ok: true, opened: OPENED, attach: vi.fn(), release })
        }),
    }
    const rig = new SessionRig('web-socket', HOME, { gate, opener, streams: 1 })
    rig.page.say(openLive(1, 101))
    await rig.run(20)
    await over(rig)
    expect(leave).not.toHaveBeenCalled()
    rig.page.say(openLive(2, 101))
    await rig.run(20)
    if (!rig.carrier.closed && rig.lines('media session ended').length === 0) {
      expect(rig.said('refused').at(-1)).toMatchObject({ stream: 2, reason: 'busy' })
    }
    answer()
    await rig.run(20)
    expect(leave).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('and an attach that throws is not released as well', async () => {
    const { gate, leave } = gateWithPlaces()
    const release = vi.fn()
    const attach = vi.fn(() => {
      throw new Error('broken')
    })
    const opener: LiveOpener = { open: async () => ({ ok: true, opened: OPENED, attach, release }) }
    const rig = new SessionRig('web-socket', HOME, { gate, opener })
    rig.page.say(openLive(1, 101))
    await rig.run(20)
    expect(rig.said('ended')).toMatchObject([{ reason: 'failed', fallback: true }])
    expect(attach).toHaveBeenCalledTimes(1)
    expect(release).not.toHaveBeenCalled()
    expect(leave).toHaveBeenCalledTimes(1)
  })
})

describe('an opener nobody waits for', () => {
  const opening = async (after: (rig: SessionRig) => Promise<void> | void): Promise<boolean> => {
    const signals: AbortSignal[] = []
    const opener: LiveOpener = {
      open: (_request, _waking, signal) => {
        signals.push(signal)
        return new Promise(() => {})
      },
    }
    const rig = new SessionRig('web-socket', HOME, { opener })
    rig.page.say(openLive(1, 101))
    await rig.run(20)
    expect(signals[0]?.aborted).toBe(false)
    await after(rig)
    return signals[0]?.aborted ?? false
  }

  it('is stopped: at its limit, when the page closes the stream, when the connection is gone', async () => {
    expect(await opening((rig) => rig.run(OPENING_MAX_MS + 100, 10))).toBe(true)
    expect(
      await opening((rig) => {
        rig.page.say({ t: 'close', stream: 1 })
        return rig.run(20)
      }),
    ).toBe(true)
    expect(await opening((rig) => rig.session.carrierLost('gone'))).toBe(true)
  })
})

describe('a page that never says hello', () => {
  it('is ended in time, and one that did is not', async () => {
    const quiet = new SessionRig('web-socket', HOME, { hello: false })
    await quiet.run(HELLO_MAX_MS - 100, 10)
    expect(quiet.carrier.closed).toBe(false)
    await quiet.run(200, 10)
    expect(quiet.carrier.closedWith).toBe('protocol-error')
    const polite = new SessionRig('web-socket', HOME)
    await polite.run(HELLO_MAX_MS + 100, 10)
    expect(polite.carrier.closed).toBe(false)
  })
})
