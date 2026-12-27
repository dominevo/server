/**
 * Each person's own word on sending what is read in their home to a model online (planning#1665).
 * A yes is for ONE destination and stands until they take it back, the hub restarts or the
 * destination moves; a no is for the next question. Held by the hub, which is what reads the home:
 * an app cannot skip it.
 */
import type {
  AiAssistChatDestination,
  AiAssistHomeConsentAnswer,
  AiAssistReach,
} from '@dominevo/types'
import type { HomeAnswerFor } from './chat-loop.js'

interface Destined {
  readonly reach: AiAssistReach
  readonly chatDestination: AiAssistChatDestination | null
}

export class HomeConsents {
  private readonly allowed = new Map<string, string>()
  private readonly declined = new Map<string, string>()

  answer(userId: string, { destinationId, answer }: AiAssistHomeConsentAnswer): void {
    this.allowed.delete(userId)
    this.declined.delete(userId)
    if (answer === 'allow') this.allowed.set(userId, destinationId)
    if (answer === 'not-this-time') this.declined.set(userId, destinationId)
  }

  /** Whether what is read in the home may go there now: always inside the house. */
  stands(userId: string, { reach, chatDestination }: Destined): boolean {
    if (reach === 'hub-local') return true
    return chatDestination !== null && this.allowed.get(userId) === chatDestination.destinationId
  }

  /** What stands for a run that begins now. A no is used up by it. */
  forRun(userId: string, served: Destined): HomeAnswerFor {
    if (this.stands(userId, served)) return { kind: 'allowed' }
    const destination = served.chatDestination
    if (destination === null) return { kind: 'declined' }
    const declined = this.declined.get(userId)
    this.declined.delete(userId)
    if (declined === destination.destinationId) return { kind: 'declined' }
    return { kind: 'ask', destination }
  }
}
