/**
 * Each person's own word on sending what is read in their home to models online (planning#1665).
 * A yes is for one destination WITH the mark it had, stands beside the others, and holds until they
 * take it back, the hub restarts, or either of the two moves; a no is for the next question. Held by
 * the hub, which is what reads the home: an app cannot skip it.
 */
import type { AiAssistDestinationMark, AiAssistHomeConsentAnswer } from '@dominevo/types'
import { type AutomaticMember, consentNeeded, isNewTo } from './automatic.js'
import type { HomeAnswerFor } from './chat-loop.js'

type Marks = ReadonlyMap<string, AiAssistDestinationMark>

const NONE: Marks = new Map()

function without(marks: Marks, ids: ReadonlySet<string>): Marks {
  return new Map([...marks].filter(([id]) => !ids.has(id)))
}

export class HomeConsents {
  private readonly allowed = new Map<string, Marks>()
  private readonly declined = new Map<string, Marks>()

  /** `destinations`: only ones this person is offered; the caller checked. */
  answer(userId: string, { destinations, answer }: AiAssistHomeConsentAnswer): void {
    const ids = new Set(destinations.map(({ destinationId }) => destinationId))
    const given = destinations.map((mark) => [mark.destinationId, mark] as const)
    const allowed = without(this.allowed.get(userId) ?? NONE, ids)
    const declined = without(this.declined.get(userId) ?? NONE, ids)
    this.allowed.set(userId, answer === 'allow' ? new Map([...allowed, ...given]) : allowed)
    this.declined.set(
      userId,
      answer === 'not-this-time' ? new Map([...declined, ...given]) : declined,
    )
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
