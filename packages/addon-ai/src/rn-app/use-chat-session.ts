/**
 * use-chat-session — the conversation of this mount, and who answers it. Leaving the app unmounts this, and
 * signing out or another person empties it: the run stops. What is kept of it is `use-past-chats`' to say.
 */
import { type AiAvailability, type AiChatChoice, useKitLanguage } from '@dominevo/viewer-kit'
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
import { type ChatState, hasPhotos, turnsToSend } from './chat-model.js'
import { type ChatPick, type Looking, pickOf } from './chat-pick.js'
import {
  type ChatAi,
  type ChatSession,
  type ChatSessionDeps,
  chatRequirement,
  createChatSession,
} from './chat-session.js'
import { useKitAi, useKitPhotos } from './kit-parts.js'
import { photoEyeOf } from './photo-eye.js'
import { type KitPhotos, type PhotoEye, readPhotoEye } from './photo-kit.js'
import { type OwnChoice, type OwnTrouble, ownChoices, troubleOf } from './own/own-accounts.js'
import { type OwnView, useOwnAccounts } from './own/use-own-accounts.js'
import { type HomeReader, useHomeReader } from './use-home-reader.js'
import { type Past, usePastChats } from './use-past-chats.js'
import { type PhotoDesk, photoDeskOf } from './photo-desk.js'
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
  /** The person's own accounts. */
  readonly accounts: OwnView
  /** Why the model of this chat cannot answer, when it is of one of them; `null` = nothing is known to be wrong. */
  readonly trouble: OwnTrouble | null
  /** What the kit says of a pick for this chat. */
  readonly availabilityOf: (pick: ChatPick) => AiAvailability
  /** The service online that answers under Automatic; `null` = none, or none to show. */
  readonly service: string | null
  /** The photos of this phone; `null`: this viewer has none. */
  readonly photos: KitPhotos | null
  /** Who looks at the photos of this chat, when it is not who answers; `null` also while there is no photo. */
  readonly photoEye: PhotoEye | null
  /** Who looks at the photos of this chat for a model that cannot; `null`: there is no photo in it. */
  readonly looking: Looking | null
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
  readonly photos: PhotoDesk
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Not a secret: it only has to differ from every other. */
const newId = (): string =>
  [Date.now(), Math.random() * 2 ** 48, Math.random() * 2 ** 48]
    .map((part) => Math.floor(part).toString(36))
    .join('-')

/**
 * Who answers a new chat. While the hub has not said whom the person chose, no other model of the hub takes that
 * place; when it was not heard, this device may, as nothing leaves it. It is then given by its own name and never as
 * Automatic, which the chat would keep, and which goes online as soon as the hub is there again.
 */
function usualPick(
  { choice, failed }: UsualView,
  choices: readonly AiChatChoice[],
  own: readonly OwnChoice[],
  automatic: Answerer,
): ChatPick | null {
  if (choice !== null) return pickOf(choice.chat, choices, own)
  if (!failed || automatic.kind !== 'ready' || automatic.who !== 'device') return null
  const device = choices.find(({ reach }) => reach === 'device')
  return device === undefined ? null : { id: device.id, label: device.label }
}

/** Nobody can answer now, or not yet: that is said also while who usually answers is not known, and nothing is sent. */
const isReason = (automatic: Answerer): boolean =>
  automatic.kind === 'none' || (automatic.kind === 'preparing' && automatic.who === 'device')

/** A model of theirs that cannot answer is asked nothing, whatever the list of the kit still says of it. */
function whoCan(trouble: OwnTrouble | null, said: AiAvailability | null): Answerer {
  if (said === null) return { kind: 'checking' }
  if (trouble !== null) return { kind: 'none', reason: 'model-not-available' }
  return answererOf(said)
}

/** `askHome`: asks the person whether what is read in the home may go to a service online. */
export function useChatSession(askHome: ChatSessionDeps['askHome']): ChatView {
  const kitAi = useKitAi()
  const { resolved } = useKitLanguage()
  const home = useHomeReader()
  const kitPhotos = useKitPhotos()
  const latest = useRef<Latest>({
    ai: kitAi,
    language: resolved,
    home,
    askHome,
    service: () => null,
    usual: null,
    photos: photoDeskOf(kitPhotos),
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
      photos: () => latest.current.photos,
    }),
  )
  const state = useSyncExternalStore(session.subscribe, session.state, session.state)
  useEffect(() => () => session.leave(), [session])
  const { past, forget } = usePastChats(
    session,
    useCallback(() => latest.current.photos, []),
  )

  const canPick = typeof kitAi.chatChoices === 'function'
  const usual = useUsualChoice(home, canPick, String(state.chatId), kitAi.revision)
  // After each answer too: it is where a key is refused, and where a quota ends.
  const accounts = useOwnAccounts(`${state.chatId}:${state.run?.id ?? 'still'}`, kitAi.revision)
  const { own, forget: forgetOwn } = accounts
  const { forget: forgetUsual } = usual
  usePersonGone(
    useCallback(() => {
      forget()
      forgetUsual()
      forgetOwn()
    }, [forget, forgetUsual, forgetOwn]),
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
  const byItself = answererOf(kitAi.availability(automatic))
  const given =
    state.pick ??
    (canPick ? usualPick(usual, choices ?? [], ownChoices(own, Date.now()), byItself) : 'auto')
  const pick = given ?? (usual.failed && isReason(byItself) ? 'auto' : null)
  const requirement = chatRequirement(kitAi, { ...asking, pick: pick ?? 'auto' })
  // What the hub offers may be older than what it says of the account.
  const trouble = troubleOf(pick, own, Date.now())
  const answerer = whoCan(trouble, pick === null ? null : kitAi.availability(requirement))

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
      usual: given,
      photos: photoDeskOf(kitPhotos),
      service: (model) =>
        model === null ? service : (choices?.find(({ id }) => id === model)?.provider ?? null),
    }
  }, [kitAi, resolved, home, askHome, service, given, choices, kitPhotos])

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

  const eye = readPhotoEye(listed)
  // While an answer is written, of that answer: a pick or a photo changed meanwhile is for the next one.
  const { run } = state
  const looksFor = run === null ? pick : (run.pick ?? pick)
  const looked = hasPhotos(run === null ? state : { ...state, photos: [] })

  const askAgain = (): void => {
    setAsked((count) => count + 1)
    // The shell reads again only when it is asked from a tap; a render repeats what it knows.
    if (given === null) usual.readAgain()
    if (pick !== null && checking) void kitAi.requestConsent(requirement)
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
    accounts,
    trouble,
    availabilityOf: (of) => kitAi.availability(chatRequirement(kitAi, { ...asking, pick: of })),
    service,
    photos: kitPhotos,
    photoEye: looked && looksFor !== null ? photoEyeOf(looksFor, choices ?? [], eye) : null,
    looking: hasPhotos(state) ? { eye } : null,
    late: checking && lateFor === asked,
    askAgain,
    openSettings: () => kitAi.openSettings(),
  }
}
