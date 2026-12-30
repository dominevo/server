/** Every command of a person, and what a view has to be a few seconds after two of them. */
import type { LiveSession } from '../live-session'
import type { TimelineState } from '../timeline-news'
import { PlayingScreen } from './playing-screen'
import type { RecordedRig } from './recorded-rig'

const MINUTE = 60_000

/** The hub, as far as the table needs it. */
export interface World {
  readonly view: RecordedRig
  /** There is footage from an hour before to an hour after it. The camera is live at another time. */
  readonly noon: number
  readonly pass: (ms: number) => Promise<void>
}

type Act = (session: LiveSession, noon: number) => void

export const NAMES = [
  'seek',
  'drag',
  'scrubCommit',
  'pause',
  'resume',
  'step',
  'setRate',
  'goLive',
  'setQuality',
] as const
export type CommandName = (typeof NAMES)[number]

const COMMANDS: Readonly<Record<CommandName, Act>> = {
  seek: ({ timeline }, noon) => timeline.seek(noon + 5 * MINUTE),
  drag: ({ timeline }, noon) => {
    timeline.scrubStart('drag')
    timeline.scrubTo(noon + 6 * MINUTE)
  },
  scrubCommit: ({ timeline }, noon) => timeline.scrubCommit(noon + 7 * MINUTE),
  pause: ({ timeline }) => timeline.pause(),
  resume: ({ timeline }) => timeline.resume(),
  step: ({ timeline }) => timeline.step(1, 'step'),
  setRate: ({ timeline }) => timeline.setRate(1.5),
  goLive: ({ timeline }) => timeline.goLive(),
  setQuality: (session) => session.setQuality('high'),
}
export const STARTS = ['live', 'playing', 'paused'] as const
export type StartName = (typeof STARTS)[number]

/** What it has to be when the hub did everything. */
export function stateAfter(start: StartName, commands: readonly CommandName[]): TimelineState {
  let where: 'live' | 'recorded' = start === 'live' ? 'live' : 'recorded'
  let isPaused = start === 'paused'
  let isDragging = false
  for (const command of commands) {
    if (command === 'goLive') [where, isPaused, isDragging] = ['live', false, false]
    if (command === 'seek') [where, isPaused, isDragging] = ['recorded', false, false]
    if (command === 'drag') [where, isDragging] = ['recorded', true]
    if (command === 'scrubCommit') [where, isDragging] = ['recorded', false]
    if (where === 'live') continue
    if (command === 'pause' || (command === 'step' && !isDragging)) isPaused = true
    if (command === 'resume') isPaused = false
  }
  if (where === 'live') return 'live'
  return isPaused || isDragging ? 'paused' : 'playing'
}

export class Person {
  readonly screen: PlayingScreen
  /** Of a start that had to ask a second time. */
  private opensBefore = 0

  constructor(private readonly world: World) {
    const { view, pass } = world
    this.screen = new PlayingScreen(view.screen, async (ms) => {
      view.frame()
      await pass(ms)
    })
  }

  /** The view is where the commands start. */
  begins(): void {
    this.opensBefore = this.world.view.opens().length
  }

  does(command: CommandName): void {
    COMMANDS[command](this.world.view.session, this.world.noon)
  }

  /** @returns what is wrong with the view, nothing when it has settled. */
  faults(expected: TimelineState | null, commands: readonly CommandName[]): readonly string[] {
    return [...this.faultsOfPicture(expected), ...this.faultsOfStream(expected, commands)]
  }

  /** What is on the screen, whatever became of the stream. */
  faultsOfPicture(expected: TimelineState | null): readonly string[] {
    const { view, noon } = this.world
    const state = view.states().at(-1)
    const shown = view.shown()
    const isRecorded = shown !== null && Math.abs(shown - noon) < 10 * MINUTE
    const stoodForMs = performance.now() - this.screen.drawnAt
    const found: string[] = []
    if (expected !== null && state !== expected) found.push(`${String(state)}, not ${expected}`)
    if (state === 'loading') found.push('loads for ever')
    if (state === 'live' && isRecorded) found.push('live over a recorded picture')
    if (state === 'playing' && !isRecorded) found.push('plays over a live picture')
    if ((state === 'playing' || state === 'live') && stoodForMs > 1_000) {
      found.push(`${state} over a picture that stands for ${String(Math.round(stoodForMs))} ms`)
    }
    if (state === 'paused' && stoodForMs < 500) found.push('paused over a picture that moves')
    return found
  }

  private faultsOfStream(
    expected: TimelineState | null,
    commands: readonly CommandName[],
  ): readonly string[] {
    const { view } = this.world
    const found: string[] = []
    // Of a live view another quality is another stream, given up for a recording and asked again after it.
    const isChange = commands.includes('setQuality')
    const opens = view.opens().length - this.opensBefore
    const allowed = isChange ? (expected === null ? 2 : 1) : 0
    if (opens > allowed) found.push(`${String(opens)} opens more`)
    // The page itself says no to what makes no sense where it is.
    const refused = view.told('refused').filter(({ reason }) => reason !== 'command-unsupported')
    if (refused.length > 0 && expected !== null) found.push(`refused ${JSON.stringify(refused)}`)
    if (view.openStreams().length !== 1) found.push(`${String(view.openStreams().length)} streams`)
    if (view.hub.sockets.length !== 1) found.push('a second connection')
    for (const name of ['trouble', 'handOver', 'denied', 'blanked'] as const) {
      if (view.events[name].mock.calls.length > 0) found.push(name)
    }
    return found
  }
}
