/**
 * Each person's own word on sending what is read in their home to models online (planning#1665).
 * A yes is for one destination WITH the mark it had, stands beside the others, and holds until they
 * take it back, the hub restarts, or either of the two moves; a no is for the next question. Held by
 * the hub, which is what reads the home: an app cannot skip it.
 */
import type { AiAssistDestinationMark } from '@dominevo/types'
import { type AutomaticMember, consentNeeded, isNewTo } from './automatic.js'
import type { HomeAnswerFor } from './chat-loop.js'

type Marks = ReadonlyMap<string, AiAssistDestinationMark>

const NONE: Marks = new Map()

function without(marks: Marks, ids: ReadonlySet<string>): Marks {
  return new Map([...marks].filter(([id]) => !ids.has(id)))
}

function idsOf(destinations: readonly AiAssistDestinationMark[]): ReadonlySet<string> {
  return new Set(destinations.map(({ destinationId }) => destinationId))
}

function entriesOf(
  destinations: readonly AiAssistDestinationMark[],
): (readonly [string, AiAssistDestinationMark])[] {
  return destinations.map((mark) => [mark.destinationId, mark] as const)
}

export class HomeConsents {
  private readonly allowed = new Map<string, Marks>()
  private readonly declined = new Map<string, Marks>()

  /** `destinations`: only ones this person is offered; the caller checked. */
  allow(userId: string, destinations: readonly AiAssistDestinationMark[]): void {
    const ids = idsOf(destinations)
    const allowed = this.allowed.get(userId) ?? NONE
    this.allowed.set(userId, new Map([...without(allowed, ids), ...entriesOf(destinations)]))
    this.declined.set(userId, without(this.declined.get(userId) ?? NONE, ids))
  }

  /** The next question that may use one of `destinations` goes without the home. The caller checked them. */
  notThisTime(userId: string, destinations: readonly AiAssistDestinationMark[]): void {
    const declined = this.declined.get(userId) ?? NONE
    this.declined.set(userId, new Map([...declined, ...entriesOf(destinations)]))
  }

  /** The yes for each of them no longer stands, whether or not it is offered now. */
  withdraw(userId: string, destinations: readonly AiAssistDestinationMark[]): void {
    this.allowed.set(userId, without(this.allowed.get(userId) ?? NONE, idsOf(destinations)))
  }

  /** All this person said is taken back: also for a destination that is switched off now. */
  takeBackAll(userId: string): void {
    this.allowed.delete(userId)
    this.declined.delete(userId)
  }

  marksOf(userId: string): AiAssistDestinationMark[] {
    return [...(this.allowed.get(userId) ?? NONE).values()]
  }

  /** Whether what is read in the home may go there now: always inside the house. */
  stands(
    userId: string,
    { reach, candidate }: Pick<AutomaticMember, 'reach' | 'candidate'>,
  ): boolean {
    if (reach === 'hub-local') return true
    return candidate !== null && !isNewTo(candidate, this.marksOf(userId))
  }

  /**
   * What stands for a run that begins now, asked for each model it comes to. The noes for the models
   * it may use are used up by it, whichever of them answers.
   */
  forRun(
    userId: string,
    members: readonly AutomaticMember[],
  ): (member: AutomaticMember) => HomeAnswerFor {
    const offered = new Set(
      members.flatMap(({ candidate }) => (candidate === null ? [] : [candidate.destinationId])),
    )
    const before = this.declined.get(userId) ?? NONE
    this.declined.set(userId, without(before, offered))
    return (member) => {
      if (this.stands(userId, member)) return { kind: 'allowed' }
      const id = member.candidate?.destinationId
      if (id === undefined || before.has(id)) return { kind: 'declined' }
      return { kind: 'ask', failure: consentNeeded('home', members, this.marksOf(userId)) }
    }
  }
}
