import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeSocket } from '../../connection/__tests__/fake-hub'
import { FEATURES, liveView, NOON, type RecordedRig, recordedView } from './recorded-rig'
import { accepts, delivers, flush, type Open } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const last = (view: RecordedRig) => view.events.sound.mock.calls.at(-1)?.[0]
const says = async (
  view: RecordedRig,
  on: boolean,
  reason: 'rate' | 'no-track' | null,
): Promise<void> => {
  const { stream } = view.hubStream()
  view.hubStream().say({ t: 'audio', stream, on, reason })
  await flush()
}
/** Live without sound. */
const silent = (open: Open, socket: FakeSocket): void => {
  accepts(open, socket, { recorded: true, audio: false })
  if (open.start.kind === 'live') delivers(socket, open.stream)
}

describe('the sound of a recording', () => {
  it('is asked for where the live camera had none: `opened` spoke of that one', async () => {
    const view = await liveView({ isMuted: false, onOpen: silent })
    expect(last(view)).toMatchObject({ state: 'silent', reason: 'no-track' })
    view.session.setMuted(true)
    view.session.timeline.seek(NOON)
    await flush()
    view.hubStream().plays(NOON, { cmd: view.last('seek').cmd, run: 2 })
    await view.shows()
    view.session.setMuted(false)
    await flush()
    expect(view.last('setAudio').on).toBe(true)
    await says(view, false, 'no-track')
    expect(last(view)).toMatchObject({ state: 'silent', reason: 'no-track', isThere: false })
    await says(view, true, null)
    expect(last(view)?.isThere).toBe(true)
  })

  it('is silent at another speed, with the reason, and there all the same', async () => {
    const view = await recordedView({
      isMuted: false,
      onOpen: (open, socket) => accepts(open, socket, { recorded: true, audio: true }),
    })
    await says(view, false, 'rate')
    expect(last(view)).toMatchObject({ state: 'silent', reason: 'rate', isThere: true })
  })
})

describe('no sound', () => {
  it('of this camera is told apart from a hub that sends none', async () => {
    const view = await liveView({ isMuted: false, onOpen: silent })
    expect(last(view)).toMatchObject({ reason: 'no-track', isThere: false, isServed: true })
    const older = await liveView({
      isMuted: false,
      onOpen: silent,
      features: () => FEATURES.filter((feature) => feature !== 'sound'),
    })
    expect(last(older)).toMatchObject({ reason: 'no-track', isThere: false, isServed: false })
  })
  it('is told again when the hub that comes back does send some', async () => {
    let isServed = false
    const view = await liveView({
      isMuted: false,
      onOpen: silent,
      features: () => FEATURES.filter((feature) => isServed || feature !== 'sound'),
    })
    expect(last(view)?.isServed).toBe(false)
    isServed = true
    view.hub.last().drop(1006)
    await flush(500)
    await view.shows()
    expect(last(view)).toMatchObject({ reason: 'no-track', isThere: false, isServed: true })
  })
})
