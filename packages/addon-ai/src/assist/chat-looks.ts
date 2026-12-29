/**
 * What the chats of each person looked at in the home (planning#1665), for the app that shows it.
 * In memory, for a few runs and a few minutes: the app keeps what it wants with its conversation,
 * the hub keeps no conversation. A person reads their own and nobody else's.
 */
import { randomUUID } from 'node:crypto'
import type {
  AiAssistChatLook,
  AiAssistChatLooks,
  AiAssistConsentDestination,
  AiAssistHomeLeftOut,
  AiOwnPassedOver,
} from '@dominevo/types'
import { chatQuestionKey } from './question-key.js'

const TTL_MS = 10 * 60_000
const MAX_PER_PERSON = 4
/** How long an app that asked about a question is known to know the answer. */
const KNOWN_MS = 60_000

interface AskedAbout {
  readonly key: string
  readonly at: number
}

interface Seen {
  readonly key: string
  readonly beganAt: number
  view: Omit<AiAssistChatLooks, 'ageMs'>
}

export interface RunLooks {
  /** The newest word on one look replaces the one before it. */
  readonly look: (look: AiAssistChatLook) => void
  readonly needsConsent: (destinations: AiAssistConsentDestination[]) => void
  readonly leftOut: (why: AiAssistHomeLeftOut) => void
  /** The person's own accounts that did not answer, before the one that did. */
  readonly passedOver: (accounts: AiOwnPassedOver[]) => void
}

export class ChatLooks {
  private readonly byPerson = new Map<string, readonly Seen[]>()
  private readonly asked = new Map<string, readonly AskedAbout[]>()

  constructor(private readonly now: () => number) {}

  begin(userId: string, question: string): RunLooks {
    this.prune()
    const seen: Seen = {
      key: chatQuestionKey(question),
      beganAt: this.now(),
      view: { runId: randomUUID(), looks: [], homeConsent: null, homeLeftOut: null },
    }
    const mine = [...(this.byPerson.get(userId) ?? []), seen]
    this.byPerson.set(userId, mine.slice(-MAX_PER_PERSON))
    return {
      look: (look) => {
        const others = seen.view.looks
        const known = others.some((one) => one.id === look.id)
        seen.view = {
          ...seen.view,
          looks: known ? others.map((one) => (one.id === look.id ? look : one)) : [...others, look],
        }
      },
      needsConsent: (homeConsent) => {
        seen.view = { ...seen.view, homeConsent }
      },
      leftOut: (homeLeftOut) => {
        seen.view = { ...seen.view, homeLeftOut }
      },
      passedOver: (ownPassedOver) => {
        if (ownPassedOver.length > 0) seen.view = { ...seen.view, ownPassedOver }
      },
    }
  }

  /**
   * Whether the app that asks this question can also ask the person for the yes about the home: it
   * asked what was looked at for it, just now. An app that was loaded before that existed never does.
   */
  knows(userId: string, question: string): boolean {
    this.prune()
    const key = chatQuestionKey(question)
    return (this.asked.get(userId) ?? []).some((one) => one.key === key)
  }

  read(userId: string, key: string): AiAssistChatLooks | null {
    this.prune()
    const others = (this.asked.get(userId) ?? []).filter((one) => one.key !== key)
    this.asked.set(userId, [...others, { key, at: this.now() }].slice(-MAX_PER_PERSON))
    const seen = (this.byPerson.get(userId) ?? []).findLast((one) => one.key === key)
    if (seen === undefined) return null
    return { ...seen.view, ageMs: Math.max(0, Math.round(this.now() - seen.beganAt)) }
  }

  /** A person the hub no longer has. */
  forget(userId: string): void {
    this.byPerson.delete(userId)
    this.asked.delete(userId)
  }

  private prune(): void {
    for (const [userId, mine] of this.asked) {
      const left = mine.filter((one) => one.at > this.now() - KNOWN_MS)
      if (left.length === 0) this.asked.delete(userId)
      else if (left.length < mine.length) this.asked.set(userId, left)
    }
    const oldest = this.now() - TTL_MS
    for (const [userId, mine] of this.byPerson) {
      const left = mine.filter((seen) => seen.beganAt > oldest)
      if (left.length === 0) this.byPerson.delete(userId)
      else if (left.length < mine.length) this.byPerson.set(userId, left)
    }
  }
}
