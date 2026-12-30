/** A jump that finds the camera taken: the clip stands, says so, and the next command plays by itself. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CLIP, type ClipRig, clipView } from './clip-hub'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const state = (view: ClipRig): unknown => view.clipStates().at(-1)
const refused = (view: ClipRig): readonly string[] =>
  view.of('refused').map(({ command, reason }) => `${command} ${reason}`)
const at = (view: ClipRig): number => view.offset() ?? Number.NaN

interface Stranded {
  readonly view: ClipRig
  /** The last position that was told, up to a quarter of a second before the picture there. */
  readonly stood: number
}

type Prepares = (view: ClipRig) => Promise<void> | void

/** Its camera was taken by somebody else when it jumped back. */
async function stranded(
  before: Prepares = () => {},
  after: Prepares = () => {},
  isOlder = false,
): Promise<Stranded> {
  const start = { kind: 'clip', ...CLIP, offsetMs: 10_000 } as const
  const view = await clipView({ start, hub: { startsAnywhere: true, isOlder } })
  await view.plays(1_000)
  await before(view)
  const stood = at(view)
  view.clips.isBusy = true
  view.session.clip.seek(1_000)
  await after(view)
  await view.plays(1_000)
  view.clips.isBusy = false
  return { view, stood }
}

async function playsFrom(view: ClipRig, fromMs: number): Promise<void> {
  await view.plays(800)
  expect(state(view)).toBe('playing')
  expect(at(view)).toBeGreaterThanOrEqual(fromMs)
  expect(at(view)).toBeLessThan(fromMs + 1_200)
  const before = at(view)
  await view.plays(1_000)
  expect(at(view) - before).toBeGreaterThan(600)
}

function standsAt(view: ClipRig, stood: number): void {
  expect(at(view)).toBeGreaterThanOrEqual(stood)
  expect(at(view)).toBeLessThanOrEqual(stood + 250)
}

const pauses: Prepares = async (view) => {
  view.session.clip.pause()
  await view.plays(100)
}

const PLACES = [
  ['while it played', undefined, undefined],
  ['while it stood', pauses, undefined],
  ['and was paused on the way', undefined, (view: ClipRig) => view.session.clip.pause()],
  [
    'and was paused and resumed on the way',
    undefined,
    (view: ClipRig) => {
      view.session.clip.pause()
      view.session.clip.resume()
    },
  ],
] as const

it.each(PLACES)('%s: it is told, and it stands at its last picture', async (_, before, after) => {
  const { view, stood } = await stranded(before, after)
  expect(refused(view)).toEqual(['seek busy'])
  expect(state(view)).toBe('paused')
  standsAt(view, stood)
  await view.plays(60_000)
  expect(state(view)).toBe('paused')
  expect(view.of('over')).toEqual([])
})

it.each(PLACES)('%s: the next jump plays by itself', async (_, before, after) => {
  const { view } = await stranded(before, after)
  view.session.clip.seek(5_000)
  await playsFrom(view, 5_000)
  expect(refused(view)).toEqual(['seek busy'])
})

it.each(PLACES)('%s: a resume goes on from the picture that is shown', async (_, before, after) => {
  const { view, stood } = await stranded(before, after)
  view.session.clip.resume()
  await playsFrom(view, stood)
  expect(refused(view)).toEqual(['seek busy'])
})

it('a pause before it is over with the refusal, also when the hub does not say what it allows', async () => {
  const { view, stood } = await stranded(pauses, undefined, true)
  view.session.clip.resume()
  await playsFrom(view, stood)
  expect(refused(view)).toEqual(['seek busy'])
})

it('a resume that finds it busy too is refused as one', async () => {
  const { view, stood } = await stranded()
  view.clips.isBusy = true
  view.session.clip.resume()
  await view.plays(1_000)
  expect(refused(view)).toEqual(['seek busy', 'resume busy'])
  expect(state(view)).toBe('paused')
  standsAt(view, stood)
})

it('a step shows the next picture, and one that finds it busy is told', async () => {
  const { view, stood } = await stranded()
  view.session.clip.step(1, 'a')
  await view.plays(800)
  expect(view.of('step')).toEqual([{ kind: 'step', stepId: 'a', isDrawn: true }])
  standsAt(view, stood + 40)
  view.clips.isBusy = true
  view.session.clip.seek(1_000)
  await view.plays(500)
  view.session.clip.step(1, 'b')
  await view.plays(800)
  expect(view.of('step').at(-1)).toEqual({ kind: 'step', stepId: 'b', isDrawn: false })
  expect(state(view)).toBe('paused')
})

it('a speed waits for the next jump', async () => {
  const { view } = await stranded()
  view.session.clip.setRate(2)
  await view.plays(300)
  expect(state(view)).toBe('paused')
  view.session.clip.seek(5_000)
  await view.plays(800)
  const before = at(view)
  await view.plays(1_000)
  expect(at(view) - before).toBeGreaterThan(1_600)
})

it('of quick jumps the last one counts, and nothing is left loading', async () => {
  const { view, stood } = await stranded(undefined, (made) => {
    made.session.clip.seek(2_000)
    made.session.clip.seek(3_000)
  })
  expect(refused(view)).toEqual(['seek busy'])
  expect(state(view)).toBe('paused')
  standsAt(view, stood)
})

it.each(
  PLACES,
)('%s: it leads to the live picture, and nothing of the clip is left', async (_, before, after) => {
  const { view } = await stranded(before, after)
  view.session.timeline.goLive()
  await view.plays(1_000)
  expect(view.opens().map(({ start }) => start.kind)).toEqual(['clip', 'live'])
  expect(view.openStreams()).toHaveLength(1)
  expect(view.clips.held).toBe(0)
  expect(view.of('over')).toMatchObject([{ reason: 'left' }])
  expect(view.events.state.mock.calls.at(-1)?.[0]).toEqual({ state: 'playing' })
  const dials = view.clips.dials
  const told = view.clipNews().length
  await view.plays(30_000)
  expect(view.clips.dials).toBe(dials)
  expect(view.clipNews()).toHaveLength(told)
})
