/**
 * use-chat-session — the conversation of this mount, and who answers it. Leaving the app unmounts this, and
 * signing out or another person empties it: the run stops. What is kept of it is `use-past-chats`' to say.
 */
import { useKitLanguage } from '@dominevo/viewer-kit'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { type Answerer, answererOf } from './chat-answerer.js'
import type { ChatState } from './chat-model.js'
import {
  type ChatAi,
  type ChatSession,
  type ChatSessionDeps,
  chatRequirement,
  createChatSession,
} from './chat-session.js'
import { useKitAi } from './kit-parts.js'
import { type HomeConsentView, useHomeConsent } from './use-home-consent.js'
import { type HomeReader, useHomeReader } from './use-home-reader.js'
import { type Past, usePastChats } from './use-past-chats.js'
import { usePersonGone } from './use-person-gone.js'

/** How long "nobody has said yet" is drawn as loading before it becomes a question with a button. */
const CHECKING_MS = 8_000

export interface ChatView {
  readonly state: ChatState
  readonly session: ChatSession
  readonly past: Past
  readonly answerer: Answerer
  /** The service online that answers for the hub, and the person's word on the data of the home. */
  readonly homeConsent: HomeConsentView
  /** Nobody has said who answers for too long. */
  readonly late: boolean
  /** Asks who answers again. */
  readonly askAgain: () => void
  readonly openSettings: () => void
}

interface Latest {
  readonly ai: ChatAi
  readonly language: string
  readonly home: HomeReader
  readonly askHome: ChatSessionDeps['askHome']
  readonly service: string | null
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** `askHome`: asks the person whether what is read in the home may go to a service online. */
export function useChatSession(askHome: ChatSessionDeps['askHome']): ChatView {
  const kitAi = useKitAi()
  const { resolved } = useKitLanguage()
  const home = useHomeReader()
  const latest = useRef<Latest>({ ai: kitAi, language: resolved, home, askHome, service: null })

  const [session] = useState(() =>
    createChatSession({
      ai: () => latest.current.ai,
      languages: () => [latest.current.language],
      now: () => Date.now(),
      home: () => latest.current.home,
      service: () => latest.current.service,
      askHome: (destination) => latest.current.askHome(destination),
      wait,
    }),
  )
  const state = useSyncExternalStore(session.subscribe, session.state, session.state)
  useEffect(() => () => session.leave(), [session])
  const { past, forget } = usePastChats(session)
  usePersonGone(forget)

  // Asked in every render, as the kit wants it.
  const [asked, setAsked] = useState(0)
  const requirement = useMemo(() => chatRequirement([resolved]), [resolved])
  const answerer = answererOf(kitAi.availability(requirement))

  const online =
    (answerer.kind === 'ready' || answerer.kind === 'preparing') && answerer.who === 'online'
  // After each answer, and in each chat: the person may have said something else meanwhile, here or elsewhere.
  const homeConsent = useHomeConsent(home, online, `${state.chatId}:${state.run?.id ?? 'still'}`)
  const service = homeConsent.consent?.destination.provider ?? null
  useLayoutEffect(() => {
    latest.current = { ai: kitAi, language: resolved, home, askHome, service }
  }, [kitAi, resolved, home, askHome, service])

  const checking = answerer.kind === 'checking'
  const [lateFor, setLateFor] = useState<number | null>(null)
  useEffect(() => {
    if (!checking) return undefined
    const timer = setTimeout(() => setLateFor(asked), CHECKING_MS)
    return () => {
      clearTimeout(timer)
      setLateFor(null)
    }
  }, [checking, asked])

  const askAgain = (): void => {
    setAsked((count) => count + 1)
    // The shell reads again only when it is asked from a tap; a render repeats what it knows.
    if (checking) void kitAi.requestConsent(requirement)
  }

  return {
    state,
    session,
    past,
    answerer,
    homeConsent,
    late: checking && lateFor === asked,
    askAgain,
    openSettings: () => kitAi.openSettings(),
  }
}
