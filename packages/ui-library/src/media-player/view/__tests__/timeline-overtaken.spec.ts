/**
 * A speed, a `resume` or a `pause` that comes before the picture of the command before it overtakes that
 * one: only the last is answered, a `pause` by its `state`. The view waits for none of the others.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveSession } from '../live-session'
import { HubModel } from './hub-model'
import { NOON, recordedRig, recordedView } from './recorded-rig'
import { Person } from './timeline-pairs'
import { flush } from './view-rig'

const HOUR = 3_600_000
/** Long enough that nothing sent meanwhile finds a picture there. */
const READ_MS = 300
const GAPS_MS = [0, 20, 90]
const NAMES = ['seek', 'setRate', 'resume', 'pause'] as const
type Name = (typeof NAMES)[number]

const RATES = [2, 1.5, 4]
const placeOf = (at: number): number => NOON + (at + 1) * 60_000

const DOES: Readonly<Record<Name, (session: LiveSession, at: number) => void>> = {
  seek: ({ timeline }, at) => timeline.seek(placeOf(at)),
  setRate: ({ timeline }, at) => timeline.setRate(RATES[at] ?? 1),
  resume: ({ timeline }) => timeline.resume(),
  pause: ({ timeline }) => timeline.pause(),
}

const ORDERS: readonly (readonly Name[])[] = NAMES.flatMap((first) =>
  NAMES.flatMap((second) => [
    [first, second],
    ...NAMES.map((third): readonly Name[] => [first, second, third]),
  ]),
)

interface Wanted {
  readonly isPaused: boolean
  readonly rate: number
  readonly fromMs: number
}

function wantedAfter(isPausedFirst: boolean, commands: readonly Name[]): Wanted {
  let wanted: Wanted = { isPaused: isPausedFirst, rate: 1, fromMs: NOON }
  for (const [at, command] of commands.entries()) {
    if (command === 'seek') wanted = { ...wanted, isPaused: false, fromMs: placeOf(at) }
    else if (command === 'setRate') wanted = { ...wanted, rate: RATES[at] ?? 1 }
    else wanted = { ...wanted, isPaused: command === 'pause' }
  }
  return wanted
}

async function faultsOf(
  answersPosition: boolean,
  isPaused: boolean,
  commands: readonly Name[],
  gapMs: number,
): Promise<readonly string[]> {
  const times = { readMs: READ_MS, aheadMs: 600 }
  const hub = new HubModel({ from: NOON - HOUR, to: NOON + HOUR, answersPosition, ...times })
  const view = recordedRig({
    start: { kind: 'recorded', atMs: NOON },
    onOpen: hub.opens,
    onCommand: hub.hears,
  })
  const person = new Person({ view, noon: NOON, pass: flush })
  view.session.start()
  await person.screen.run(800)
  if (isPaused) {
    view.session.timeline.pause()
    await person.screen.run(200)
  }
  person.begins()
  for (const [at, command] of commands.entries()) {
    if (at > 0) await person.screen.run(gapMs)
    DOES[command](view.session, at)
  }
  await person.screen.run(2_500)
  const wanted = wantedAfter(isPaused, commands)
  const faults = [...person.faults(wanted.isPaused ? 'paused' : 'playing', [])]
  const before = view.shown() ?? 0
  await person.screen.run(1_000)
  const played = (view.shown() ?? 0) - before
  const isAsFast = Math.abs(played - (wanted.isPaused ? 0 : wanted.rate * 1_000)) <= 200
  if (!isAsFast) faults.push(`${String(played)} ms in a second, not at ${String(wanted.rate)}x`)
  if (before < wanted.fromMs || before > wanted.fromMs + 20_000) {
    faults.push(`shows ${String(before - wanted.fromMs)} ms from where it was sent`)
  }
  view.session.close()
  vi.clearAllTimers()
  const said = `${isPaused ? 'paused' : 'playing'}, ${commands.join(' + ')}, ${String(gapMs)} ms`
  return faults.map((fault) => `${said}: ${fault}`)
}

describe('commands sent before a picture comes', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'],
    })
  })
  afterEach(() => void vi.useRealTimers())

  for (const answersPosition of [true, false]) {
    for (const isPaused of [false, true]) {
      const hub = answersPosition ? 'that answers a position still' : 'that answers only the last'
      it(`leave a ${isPaused ? 'paused' : 'playing'} view as the last says, by a hub ${hub}`, async () => {
        const faults: string[] = []
        for (const commands of ORDERS) {
          for (const gapMs of GAPS_MS) {
            faults.push(...(await faultsOf(answersPosition, isPaused, commands, gapMs)))
          }
        }
        expect(faults).toEqual([])
      }, 120_000)
    }
  }
})

describe('a position that a pause overtakes', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('is not answered by a run the hub began by itself before it stood', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.seek(placeOf(0))
    timeline.pause()
    view.hubStream().plays(NOON + 400, { state: 'playing' })
    await view.shows()
    expect(view.shown()).toBe(NOON)
    expect(view.states().at(-1)).toBe('loading')
  })

  it('is shown when its own picture comes after such a run', async () => {
    const view = await recordedView()
    const { timeline } = view.session
    timeline.seek(placeOf(0))
    timeline.pause()
    await flush()
    const { cmd } = view.last('seek')
    view.hubStream().say({ t: 'state', stream: view.opens()[0]?.stream ?? 0, state: 'paused' })
    view.hubStream().plays(NOON + 400, { isStill: true, state: 'paused' })
    await view.shows()
    view.hubStream().plays(placeOf(0), { isStill: true, state: 'paused', cmd })
    await view.shows()
    expect(view.shown()).toBe(placeOf(0))
    expect(view.states().at(-1)).toBe('paused')
  })
})
