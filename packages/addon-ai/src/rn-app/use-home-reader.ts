/**
 * use-home-reader — what this app asks the hub itself (planning#1665): what was looked at in the home for an answer,
 * which service online may get that, and the person's own word on it and on a change it proposed. Nothing else of the hub is reached from here, and no
 * other source of the app reaches it: the chat goes through the kit.
 */
import { useCapClient } from '@dominevo/viewer-kit'
import { useMemo } from 'react'
import { chatQuestionKey } from '../assist/question-key.js'
import {
  type ChangeResult,
  type HomeConsent,
  type HomeDestination,
  type HomeLooks,
  readChangeResult,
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
}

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
      takeBack: async () => {
        try {
          // One yes covered every service the chat may go to, so all of them are taken back.
          const offered = readOffered(
            await hub.query(CAP, 'getAvailability', {}, { deadlineMs: DEADLINE_MS }),
          )
          return offered !== null && (await say(offered, 'ask-again'))
        } catch {
          return false
        }
      },
    }
  }, [hub])
}
