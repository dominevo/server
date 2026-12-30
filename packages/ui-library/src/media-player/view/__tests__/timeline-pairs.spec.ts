/**
 * Every pair of commands, from a live picture and from a recording that plays or stands, one right
 * after the other or not, on a hub that does all of it or says no to one of them. Whatever it was,
 * a few seconds later the view has settled, on the stream it had.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HubModel } from './hub-model'
import { NOON, recordedRig } from './recorded-rig'
import {
  type CommandName,
  NAMES,
  Person,
  STARTS,
  type StartName,
  stateAfter,
  type World,
} from './timeline-pairs'
import { flush } from './view-rig'

const HOUR = 3_600_000
const SETTLES_MS = 1_600
/** Together, while the first is looked up, and when it is on the screen. */
const GAPS_MS = [0, 40, 700]
const SHORT_GAPS_MS = [0, 40]

interface Scene {
  readonly hub: HubModel
  readonly person: Person
  readonly world: World
}

async function sceneOf(start: StartName): Promise<Scene> {
  const hub = new HubModel({ from: NOON - HOUR, to: NOON + HOUR, aheadMs: 600 })
  const view = recordedRig({
    ...(start === 'live' ? {} : { start: { kind: 'recorded', atMs: NOON } }),
    onOpen: hub.opens,
    onCommand: hub.hears,
  })
  const world = { view, noon: NOON, pass: flush }
  const person = new Person(world)
  view.session.start()
  await person.screen.run(500)
  if (start === 'paused') {
    view.session.timeline.pause()
    await person.screen.run(200)
  }
  person.begins()
  return { hub, person, world }
}

const JUDGE_FIRST = 'the judge of rights, to the first'
const JUDGE_SECOND = 'the judge of rights, to the second'

/** What the hub says no to: nothing, or one of the two commands, as each place that can refuse. */
const REFUSALS = {
  nothing: () => undefined,
  'the recorder, to the first': (hub, isFirst) => void (hub.reads = !isFirst),
  'the recorder, to the second': (hub, isFirst) => void (hub.reads = isFirst),
  [JUDGE_FIRST]: (hub, isFirst) => void (hub.mayWatch = !isFirst),
  [JUDGE_SECOND]: (hub, isFirst) => void (hub.mayWatch = isFirst),
  'the camera, to every goLive': (hub) => void (hub.opensLive = false),
} satisfies Record<string, (hub: HubModel, isFirst: boolean) => void>

async function faultsOf(
  start: StartName,
  commands: readonly CommandName[],
  gapMs: number,
  refuse: (hub: HubModel, isFirst: boolean) => void,
): Promise<readonly string[]> {
  const { hub, person, world } = await sceneOf(start)
  const isRefusing = refuse !== REFUSALS.nothing
  for (const [at, command] of commands.entries()) {
    // What is sent is judged when it arrives.
    if (at > 0) await person.screen.run(isRefusing ? Math.max(gapMs, 1) : gapMs)
    refuse(hub, at === 0)
    person.does(command)
  }
  await person.screen.run(SETTLES_MS)
  // The judge ends a stream that shows what is not for this person, and the view opens another one.
  const isJudged = refuse === REFUSALS[JUDGE_FIRST] || refuse === REFUSALS[JUDGE_SECOND]
  const faults = isJudged
    ? person.faultsOfPicture(null)
    : person.faults(isRefusing ? null : stateAfter(start, commands), commands)
  world.view.session.close()
  vi.clearAllTimers()
  const said = `${start}, ${commands.join(' + ')} after ${String(gapMs)} ms`
  return faults.map((fault) => `${said}: ${fault}`)
}

describe('two commands of a person', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'],
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  for (const start of STARTS) {
    // The hub tells some things only the first time.
    it(`and the same two again settle on a view that is ${start}`, async () => {
      const faults: string[] = []
      for (const first of NAMES) {
        for (const second of NAMES) {
          for (const gapMs of GAPS_MS) {
            const commands = [first, second, first, second]
            faults.push(...(await faultsOf(start, commands, gapMs, REFUSALS.nothing)))
          }
        }
      }
      expect(faults).toEqual([])
    }, 120_000)
  }

  // The hub forgets a pause with the recording, and keeps it over a `goLive` it refused at once.
  for (const who of ['nothing', JUDGE_FIRST, 'the camera, to every goLive'] as const) {
    it(`a pause from before goLive is none for the next recording, refused by ${who}`, async () => {
      const faults: string[] = []
      for (const between of [
        ['drag', 'pause', 'scrubCommit', 'resume'],
        ['pause', 'drag', 'scrubCommit', 'resume'],
        ['drag', 'pause', 'scrubCommit'],
        ['seek', 'pause', 'resume'],
      ] as const) {
        for (const gapMs of GAPS_MS) {
          faults.push(...(await faultsOf('paused', ['goLive', ...between], gapMs, REFUSALS[who])))
        }
      }
      expect(faults).toEqual([])
    }, 120_000)
  }

  for (const [who, refuse] of Object.entries(REFUSALS)) {
    for (const start of STARTS) {
      it(`settle on a view that is ${start}, refused by ${who}`, async () => {
        const faults: string[] = []
        for (const first of NAMES) {
          for (const second of NAMES) {
            for (const gapMs of refuse === REFUSALS.nothing ? GAPS_MS : SHORT_GAPS_MS) {
              faults.push(...(await faultsOf(start, [first, second], gapMs, refuse)))
            }
          }
        }
        expect(faults).toEqual([])
      }, 120_000)
    }
  }
})
