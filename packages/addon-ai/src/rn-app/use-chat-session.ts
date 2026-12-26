/**
 * use-chat-session — the conversation of this mount, and who answers it. Leaving the app unmounts this, and
 * signing out or another person empties it: the run stops and the conversation is gone, nothing is kept anywhere.
 */
import { useKitLanguage } from '@dominevo/viewer-kit'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { type Answerer, answererOf } from './chat-answerer.js'
import type { ChatState } from './chat-model.js'
import {
  type ChatAi,
  type ChatSession,
  chatRequirement,
  createChatSession,
} from './chat-session.js'
import { useKitAi } from './kit-parts.js'
import { usePersonGone } from './use-person-gone.js'

/** How long "nobody has said yet" is drawn as loading before it becomes a question with a button. */
const CHECKING_MS = 8_000

export interface ChatView {
  readonly state: ChatState
  readonly session: ChatSession
  readonly answerer: Answerer
  /** Nobody has said who answers for too long. */
  readonly late: boolean
  /** Asks who answers again. */
  readonly askAgain: () => void
  readonly openSettings: () => void
}

export function useChatSession(): ChatView {
  const kitAi = useKitAi()
  const { resolved } = useKitLanguage()
  const latest = useRef<{ readonly ai: ChatAi; readonly language: string }>({
    ai: kitAi,
    language: resolved,
  })
  useLayoutEffect(() => {
    latest.current = { ai: kitAi, language: resolved }
  }, [kitAi, resolved])

  const [session] = useState(() =>
    createChatSession({
      ai: () => latest.current.ai,
      languages: () => [latest.current.language],
      now: () => Date.now(),
    }),
  )
  const state = useSyncExternalStore(session.subscribe, session.state, session.state)
  useEffect(() => () => session.leave(), [session])
  usePersonGone(session.leave)

  // Asked in every render, as the kit wants it.
  const [asked, setAsked] = useState(0)
  const requirement = useMemo(() => chatRequirement([resolved]), [resolved])
  const answerer = answererOf(kitAi.availability(requirement))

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
    answerer,
    late: checking && lateFor === asked,
    askAgain,
    openSettings: () => kitAi.openSettings(),
  }
}
