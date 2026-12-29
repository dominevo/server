/**
 * use-home-reader — what this app asks the hub itself (planning#1665): what was looked at in the home for an answer,
 * which service online may get that, who usually answers this person, and their own word on all of it and on a change
 * it proposed. Nothing else of the hub is reached from here, and no other source of the app reaches it: the chat goes
 * through the kit.
 */
import { useCapClient } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { chatQuestionKey } from '../assist/question-key.js'
import {
  type ChangeResult,
  field,
  type HomeConsent,
  type HomeDestination,
  type HomeLooks,
  type UsualChoice,
  readChangeResult,
  readChoices,
  readConsent,
  readLooks,
  readOffered,
} from './home-looks.js'

const CAP = 'aiAssist'
const CHANGE_CAP = 'homeChange'
/** What was looked at is worth a short wait, never the answer's. */
const DEADLINE_MS = 3_000

export interface HomeReader {
  /** The newest answer to this question; `null` when the hub knows none, or was not heard. */
  readonly looks: (question: string) => Promise<HomeLooks | null>
  /** Yes, or not for this question. `false`: the hub did not hear it. */
  readonly answer: (destinations: readonly HomeDestination[], allow: boolean) => Promise<boolean>
  /** The person's yes or no to one proposed change. `null`: the hub was not heard, and it may have been made. */
  readonly change: (token: string, confirm: boolean) => Promise<ChangeResult | null>
  /** Who answers online now; `null` when nothing does, or the hub was not heard. */
  readonly consent: () => Promise<HomeConsent | null>
  /** Every yes is taken back: the next question that needs one asks. `false`: the hub did not hear it. */
  readonly takeBack: () => Promise<boolean>
  /** The services online that may get the data of the home now; `null`: the hub was not heard, or not on each. */
  readonly given: () => Promise<readonly HomeDestination[] | null>
  /** `null`: the hub was not heard. */
  readonly usual: () => Promise<UsualChoice | null>
  readonly setUsual: (chat: string) => Promise<UsualSaved>
}

/** `gone`: the hub does not offer that model now. `unheard`: it did not answer, and may have kept it. */
export type UsualSaved = 'saved' | 'gone' | 'unheard'

type Word = 'allow' | 'not-this-time' | 'ask-again'

export function useHomeReader(): HomeReader {
  const hub = useCapClient()
  return useMemo(() => {
    const say = async (services: readonly HomeDestination[], answer: Word): Promise<boolean> => {
      try {
        const destinations = services.map(({ destinationId, usesYourData }) => ({
          destinationId,
          usesYourData,
        }))
        await hub.mutate(CAP, 'answerHomeConsent', { destinations, answer })
        return true
      } catch {
        return false
      }
    }
    return {
      looks: async (question) => {
        try {
          const input = { question: chatQuestionKey(question) }
          return readLooks(await hub.query(CAP, 'getChatLooks', input, { deadlineMs: DEADLINE_MS }))
        } catch {
          // An older hub, or a moment without it: the answer is the same without this.
          return null
        }
      },
      consent: async () => {
        try {
          return readConsent(
            await hub.query(CAP, 'getHomeConsent', {}, { deadlineMs: DEADLINE_MS }),
          )
        } catch {
          return null
        }
      },
      change: async (token, confirm) => {
        try {
          return readChangeResult(await hub.mutate(CHANGE_CAP, 'answer', { token, confirm }))
        } catch {
          return null
        }
      },
      answer: (services, allow) => say(services, allow ? 'allow' : 'not-this-time'),
      // No service is named: the hub takes back all of them, also those it does not offer now.
      takeBack: () => say([], 'ask-again'),
      given: async () => {
        try {
          const wait = { deadlineMs: DEADLINE_MS }
          const offered = readOffered(await hub.query(CAP, 'getAvailability', {}, wait))
          if (offered === null) return null
          const said = await Promise.all(
            offered.map(async ({ destinationId }) =>
              readConsent(await hub.query(CAP, 'getHomeConsent', { destinationId }, wait)),
            ),
          )
          return said.flatMap((one) => (one?.allowed === true ? [one.destination] : []))
        } catch {
          return null
        }
      },
      usual: async () => {
        try {
          return readChoices(await hub.query(CAP, 'getChoices', {}, { deadlineMs: DEADLINE_MS }))
        } catch {
          return null
        }
      },
      setUsual: async (chat) => {
        try {
          const said = await hub.mutate(CAP, 'setChoice', { ability: 'chat', choice: chat })
          return field(said, 'status') === 'saved' ? 'saved' : 'gone'
        } catch {
          return 'unheard'
        }
      },
    }
  }, [hub])
}
