/** Every order of two and three commands that a person can send before a picture comes. */
import type { ClipCommands } from '../clip-news'

type Paced = Pick<ClipCommands, 'seek' | 'setRate' | 'resume' | 'pause'>

const NAMES = ['seek', 'setRate', 'resume', 'pause'] as const
type Name = (typeof NAMES)[number]
const RATES = [2, 1.5, 4]

/** Together, on the wire, and while it is looked up. */
export const GAPS_MS: readonly number[] = [0, 20, 90]

export const ORDERS: readonly (readonly Name[])[] = NAMES.flatMap((first) =>
  NAMES.flatMap((second) => [
    [first, second],
    ...NAMES.map((third): readonly Name[] => [first, second, third]),
  ]),
)

export function does(paced: Paced, name: Name, at: number, placeOf: (at: number) => number): void {
  if (name === 'seek') paced.seek(placeOf(at))
  else if (name === 'setRate') paced.setRate(RATES[at] ?? 1)
  else paced[name]()
}

export interface Wanted {
  readonly isPaused: boolean
  readonly rate: number
  /** The command that says where. `null`: where it was. */
  readonly placeAt: number | null
}

export function wantedAfter(isPausedFirst: boolean, commands: readonly Name[]): Wanted {
  let wanted: Wanted = { isPaused: isPausedFirst, rate: 1, placeAt: null }
  for (const [at, command] of commands.entries()) {
    if (command === 'seek') wanted = { ...wanted, isPaused: false, placeAt: at }
    else if (command === 'setRate') wanted = { ...wanted, rate: RATES[at] ?? 1 }
    else wanted = { ...wanted, isPaused: command === 'pause' }
  }
  return wanted
}

/** @returns what is wrong with a view that was seen at two moments, a second apart. */
export function faultsOfPace(
  wanted: Wanted,
  from: number,
  before: number,
  after: number,
  /** So seldom a position is told. */
  slackMs = 0,
): string[] {
  const faults: string[] = []
  const played = after - before
  const due = wanted.isPaused ? 0 : wanted.rate * 1_000
  if (Math.abs(played - due) > Math.max(200, slackMs * wanted.rate))
    faults.push(`${String(played)} ms in a second, not ${String(due)}`)
  if (before < from || before > from + 20_000) {
    faults.push(`shows ${String(before - from)} ms from where it was sent`)
  }
  return faults
}
