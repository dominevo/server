/**
 * use-chat-session — the conversation of this mount, and who answers it. Leaving the app unmounts this, and
 * signing out or another person empties it: the run stops. What is kept of it is `use-past-chats`' to say.
 */
import { type AiChatChoice, useKitLanguage } from '@dominevo/viewer-kit'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { type Answerer, answererOf } from './chat-answerer.js'
import { type ChatState, turnsToSend } from './chat-model.js'
import { type ChatPick, pickOf } from './chat-pick.js'
import {
  type ChatAi,
  type ChatSession,
  type ChatSessionDeps,
  chatRequirement,
  createChatSession,
} from './chat-session.js'
import { useKitAi } from './kit-parts.js'
import { type HomeReader, useHomeReader } from './use-home-reader.js'
import { type Past, usePastChats } from './use-past-chats.js'
import { useOnlineService } from './use-online-service.js'
import { usePersonGone } from './use-person-gone.js'
import { type UsualView, useUsualChoice } from './use-usual-choice.js'

/** How long "nobody has said yet" is drawn as loading before it becomes a question with a button. */
const CHECKING_MS = 8_000

export interface ChatView {
  readonly state: ChatState
  readonly session: ChatSession
  readonly past: Past
  readonly answerer: Answerer
  readonly home: HomeReader
  /** Who answers the next question of this chat; `null` = who usually does is not known yet. */
  readonly pick: ChatPick | null
  /** Who may be picked, Automatic apart; `null`: nobody can be, this viewer is older or none of them can answer. */
  readonly choices: readonly AiChatChoice[] | null
  readonly usual: UsualView
  /** The service online that answers under Automatic; `null` = none, or none to show. */
  readonly service: string | null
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
  readonly service: ChatSessionDeps['service']
  readonly usual: ChatPick | null
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Not a secret: it only has to differ from every other. */
const newId = (): string =>
  [Date.now(), Math.random() * 2 ** 48, Math.random() * 2 ** 48]
    .map((part) => Math.floor(part).toString(36))
    .join('-')

/**
 * Who answers a new chat. While the hub has not said whom the person chose, no other model of the hub takes that
 * place; when it was not heard, this device may, as nothing leaves it, and so may the reason why nobody can.
 */
function usualPick(
  { choice, failed }: UsualView,
  choices: readonly AiChatChoice[],
  automatic: Answerer,
): ChatPick | null {
  if (choice !== null) return pickOf(choice.chat, choices)
  if (!failed || automatic.kind === 'checking') return null
  return automatic.kind === 'none' || automatic.who === 'device' ? 'auto' : null
}

/** `askHome`: asks the person whether what is read in the home may go to a service online. */
export function useChatSession(askHome: ChatSessionDeps['askHome']): ChatView {
  const kitAi = useKitAi()
  const { resolved } = useKitLanguage()
  const home = useHomeReader()
  const latest = useRef<Latest>({
    ai: kitAi,
    language: resolved,
    home,
    askHome,
    service: () => null,
    usual: null,
  })

  const [session] = useState(() =>
    createChatSession({
      ai: () => latest.current.ai,
      languages: () => [latest.current.language],
      now: () => Date.now(),
      home: () => latest.current.home,
      newId,
      usual: () => latest.current.usual,
      service: (model) => latest.current.service(model),
      askHome: (services) => latest.current.askHome(services),
      wait,
    }),
  )
  const state = useSyncExternalStore(session.subscribe, session.state, session.state)
  useEffect(() => () => session.leave(), [session])
  const { past, forget } = usePastChats(session)

  const canPick = typeof kitAi.chatChoices === 'function'
  const usual = useUsualChoice(home, canPick, String(state.chatId))
  const { forget: forgetUsual } = usual
  usePersonGone(
    useCallback(() => {
      forget()
      forgetUsual()
    }, [forget, forgetUsual]),
  )

  // Asked in every render, as the kit wants it.
  const [asked, setAsked] = useState(0)
  const asking = useMemo(
    () => ({
      languages: [resolved],
      conversation: state.conversation,
      turns: turnsToSend(state),
    }),
    [resolved, state],
  )
  const automatic = chatRequirement(kitAi, { ...asking, pick: 'auto' })
  const listed = kitAi.chatChoices?.(automatic).find(({ ability }) => ability === 'chat')
  const choices = listed?.choices ?? null
  const pick =
    state.pick ??
    (canPick ? usualPick(usual, choices ?? [], answererOf(kitAi.availability(automatic))) : 'auto')
  const requirement = chatRequirement(kitAi, { ...asking, pick: pick ?? 'auto' })
  const answerer: Answerer =
    pick === null ? { kind: 'checking' } : answererOf(kitAi.availability(requirement))

  const online =
    pick === 'auto' &&
    (answerer.kind === 'ready' || answerer.kind === 'preparing') &&
    answerer.who === 'online'
  // After each answer, and in each chat: the person may have said something else meanwhile, here or elsewhere.
  const service = useOnlineService(home, online, `${state.chatId}:${state.run?.id ?? 'still'}`)
  useLayoutEffect(() => {
    latest.current = {
      ai: kitAi,
      language: resolved,
      home,
      askHome,
      usual: pick,
      service: (model) =>
        model === null ? service : (choices?.find(({ id }) => id === model)?.provider ?? null),
    }
  }, [kitAi, resolved, home, askHome, service, pick, choices])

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
    if (pick === null) usual.readAgain()
    else if (checking) void kitAi.requestConsent(requirement)
  }

  return {
    state,
    session,
    past,
    answerer,
    home,
    pick,
    choices,
    usual,
    service,
    late: checking && lateFor === asked,
    askAgain,
    openSettings: () => kitAi.openSettings(),
  }
}
