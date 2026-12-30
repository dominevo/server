/** Between a clip and the camera of the view: one leads to the other, and neither has a part of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLIP,
  CLIP_FEATURES,
  type ClipRig,
  type ClipRigOptions,
  clipRig,
  clipView,
  NOON,
} from './clip-hub'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const kinds = (view: ClipRig): readonly string[] => view.opens().map(({ start }) => start.kind)
const viewState = (view: ClipRig): unknown => view.events.state.mock.calls.at(-1)?.[0]

async function camera(options: ClipRigOptions = {}): Promise<ClipRig> {
  const view = clipRig(options)
  view.session.start()
  await view.plays(200)
  return view
}

describe.each([
  ['live', { kind: 'live' }],
  ['a recording', { kind: 'recorded', atMs: NOON }],
] as const)('from %s', (_, start) => {
  it('to a clip of another camera and back to live, one stream at a time', async () => {
    const view = await camera({ start })
    const emptied = view.events.blanked.mock.calls.length
    view.session.clip.open({ ...CLIP, camera: 77, offsetMs: 3_000 })
    await view.plays(1_000)
    expect(view.opens().at(-1)).toMatchObject({ camera: 77, start: { offsetMs: 3_000 } })
    expect(view.clipStates().at(-1)).toBe('playing')
    expect(view.openStreams()).toHaveLength(1)
    // The last picture stays until the first one of the clip.
    expect(view.events.blanked.mock.calls).toHaveLength(emptied)
    view.session.timeline.goLive()
    await view.plays(500)
    expect(kinds(view)).toEqual([start.kind, 'clip', 'live'])
    expect(view.opens().at(-1)?.camera).toBe(615)
    expect(view.openStreams()).toHaveLength(1)
    expect(view.of('over')).toMatchObject([{ reason: 'left', isFinal: false }])
    expect(viewState(view)).toEqual({ state: 'playing' })
    expect(view.session.shownCapturedAtMs).not.toBeNull()
  })

  it('to a clip and into a recording', async () => {
    const view = await camera({ start })
    view.session.clip.open(CLIP)
    await view.plays(1_000)
    view.session.timeline.seek(NOON + 60_000)
    await view.plays(300)
    expect(view.opens().at(-1)?.start).toEqual({ kind: 'recorded', atMs: NOON + 60_000 })
    expect(view.told('position').at(-1)?.atMs).toBeGreaterThanOrEqual(NOON + 60_000)
    expect(view.clips.held).toBe(0)
  })
})

it('the timeline of the camera hears nothing of a clip, and a clip nothing of the camera', async () => {
  const view = await camera({ start: { kind: 'recorded', atMs: NOON } })
  view.session.clip.open(CLIP)
  await flush()
  const before = view.told('position').length
  await view.plays(1_000)
  expect(view.told('position')).toHaveLength(before)
  expect(view.of('position').every(({ offsetMs }) => offsetMs < 20_000)).toBe(true)
})

it('a command of the camera that leads nowhere leaves the clip alone, and says so', async () => {
  const view = await clipView()
  const { timeline } = view.session
  timeline.pause()
  timeline.setRate(2)
  timeline.step(1, 's')
  timeline.seek(Number.NaN)
  await view.plays(500)
  expect(view.told('refused').map(({ command, reason }) => `${command} ${reason}`)).toEqual([
    'pause command-unsupported',
    'setRate command-unsupported',
    'step command-unsupported',
    'seek bad-request',
  ])
  expect(view.told('step')).toEqual([{ kind: 'step', stepId: 's', isDrawn: false }])
  expect(view.clipStates().at(-1)).toBe('playing')
  expect(kinds(view)).toEqual(['clip'])
})

it('a drag on the timeline of the camera leads out of the clip', async () => {
  const view = await clipView()
  view.session.timeline.scrubStart()
  view.session.timeline.scrubTo(NOON)
  view.session.timeline.scrubCommit(NOON)
  await view.plays(300)
  expect(view.opens().at(-1)?.start).toEqual({ kind: 'recorded', atMs: NOON })
  expect(view.of('over')).toMatchObject([{ reason: 'left' }])
})

it('what the camera waited for does not come back under a clip', async () => {
  const view = await camera()
  view.clips.refusesCamera = 'source-unavailable'
  view.hub.last().drop(1006)
  await flush()
  const before = view.opens().length
  view.session.clip.open(CLIP)
  await view.plays(3_000)
  await flush(60_000)
  expect(kinds(view).slice(before)).toEqual(['clip'])
})

it('a clip that is over gives way to the live picture', async () => {
  const view = await clipView({ hub: { refuses: 'battery-asleep' } })
  view.session.timeline.goLive()
  await view.plays(500)
  expect(kinds(view)).toEqual(['clip', 'live'])
  expect(viewState(view)).toEqual({ state: 'playing' })
})

it('a quality chosen in a clip is the one the camera is asked for after it', async () => {
  const view = await clipView()
  view.session.setQuality('high')
  view.session.timeline.goLive()
  await view.plays(500)
  expect(view.opens().map(({ profile }) => profile)).toEqual(['low', 'high'])
})

it('nobody talks through a clip', async () => {
  const askForSession = vi.fn()
  const openMicrophone = vi.fn()
  const view = await clipView({
    talk: { askForSession, openMicrophone },
    features: () => [...CLIP_FEATURES, 'talk'],
  })
  view.session.talk.start()
  await flush()
  expect(view.events.talk.mock.calls.at(-1)?.[0]).toMatchObject({ obstacle: 'recording' })
  expect(askForSession).not.toHaveBeenCalled()
  expect(openMicrophone).not.toHaveBeenCalled()
  expect(view.opens()[0]?.talk).toBe(false)
})
