/**
 * chat-session — the conversation and the assistant together, without a screen (planning#1563).
 *
 * The state changes at once, not at the next render: a second tap finds the first one's run or question already there.
 * Text goes out only from `send` and `redo`, each one a tap, and only to the engine the kit fixed; whatever it
 * answers is the answer, and nothing is asked again by itself. One exception, also a tap: the hub stopped because it
 * needs the person's yes or no about the data of the home, and with their answer the same question is asked again, once.
 */
import type {
  AiAvailability,
  AiChatInput,
  AiChatRequirement,
  AiChatResult,
  AiChatTurn,
  AiConsentAnswer,
  AiReach,
  AiRequirement,
  AiRun,
  KitAi,
  KitAiSchema,
} from '@dominevo/viewer-kit'
import { CHAT_INSTRUCTIONS } from './chat-instructions.js'
import {
  type ChatEvent,
  type ChatPhoto,
  type ChatState,
  canRedo,
  cardOf,
  EMPTY_CHAT,
  type ChatNotice,
  type OpenedChat,
  reduceChat,
  turnsToAsk,
  turnsToSend,
} from './chat-model.js'
import { type ChatPick, pickId } from './chat-pick.js'
import type { HomeDestination, HomeLooks } from './home-looks.js'
import type { HomeReader } from './use-home-reader.js'

/** What the chat uses of the kit's `useKitAi`. */
export interface ChatAi {
  availability(requirement: AiRequirement): AiAvailability
  requestConsent(requirement: AiRequirement): Promise<AiConsentAnswer>
  chat(input: AiChatInput): AiRun<AiChatResult>
  /** Absent on an older viewer: nobody can be picked there, and nothing of a pick is said to it. */
  readonly chatChoices?: KitAi<KitAiSchema>['chatChoices']
}

export interface ChatSessionDeps {
  /** The assistant as it is now: the kit hands out another object when something changed. */
  readonly ai: () => ChatAi
  /** BCP 47 tags of the conversation. */
  readonly languages: () => readonly string[]
  readonly now: () => number
  /** What the hub says it looked at in the home. */
  readonly home: () => Pick<HomeReader, 'looks' | 'answer' | 'change'>
  /** Another one each time, never used before: the name of a conversation. */
  readonly newId: () => string
  /** Who answers a new chat; `null` = nobody knows yet. */
  readonly usual: () => ChatPick | null
  /** The service online behind a model, or, without one, the one that answers now; `null` = none, or none to show. */
  readonly service: (model: string | null) => string | null
  /** Asks the person whether what is read in the home may go to this service. */
  readonly askHome: (services: readonly HomeDestination[]) => Promise<boolean>
  readonly wait: (ms: number) => Promise<void>
  readonly photos: () => SessionPhotos
}

/** The photos of the person on this phone. */
export interface SessionPhotos {
  /** Which of these are not there any more. */
  readonly gone: (ids: readonly string[]) => Promise<readonly string[]>
  /** Deletes these, which nothing needs. */
  readonly discard: (ids: readonly string[]) => void
}

export interface ChatSession {
  readonly state: () => ChatState
  readonly subscribe: (listener: () => void) => () => void
  readonly type: (text: string) => void
  /** Photos for the message being written. */
  readonly attach: (photos: readonly ChatPhoto[]) => void
  /** One of them is not to be sent: it is deleted. */
  readonly detach: (id: string) => void
  /** These are not on the phone any more. */
  readonly lost: (ids: readonly string[]) => void
  readonly notice: (notice: ChatNotice) => void
  /** Only from a tap: it may open the shell's consent sheet. */
  readonly send: () => void
  /** Only from a tap. Asks the last question again; its answer is replaced. */
  readonly redo: () => void
  /** Only from a tap on the card of a proposed change: the person's yes or no to exactly what it shows. */
  readonly answerCard: (token: string, confirm: boolean) => void
  readonly stop: () => void
  /** Another chat. An answer being written is stopped. */
  readonly renew: () => void
  /** One of the chats kept, to go on with. An answer being written is stopped. */
  readonly open: (chat: OpenedChat) => void
  /** Only from a tap: it may open the shell's consent sheet, and after a no the pick stays as it was. */
  readonly pick: (pick: ChatPick) => void
  /** The app goes: the run is stopped and nothing stays on the screen, the typed text included. */
  readonly leave: () => void
}

type Ask = 'sent' | 'redone'

/** Between two reads of what is being looked at; longer each time while the hub has nothing to say. */
const LOOKS_MS = 600
const LOOKS_MOST_MS = 5_000

/** What is asked about, before and with a question. */
export interface AskedChat {
  readonly languages: readonly string[]
  readonly conversation: string
  readonly turns: readonly AiChatTurn[]
  readonly pick: ChatPick
}

/** An older viewer knows no conversation and no pick, and gets none. */
export function chatRequirement(
  ai: Pick<ChatAi, 'chatChoices'>,
  { languages, conversation, turns, pick }: AskedChat,
): AiChatRequirement {
  if (typeof ai.chatChoices !== 'function') return { task: 'chat', languages }
  return { task: 'chat', languages, conversation, turns, choice: { chat: pickId(pick) } }
}

export function createChatSession(deps: ChatSessionDeps): ChatSession {
  let state: ChatState = { ...EMPTY_CHAT, conversation: deps.newId() }
  let current: AiRun<AiChatResult> | null = null
  const listeners = new Set<() => void>()

  const apply = (event: ChatEvent): void => {
    const next = reduceChat(state, event)
    if (next === state) return
    state = next
    for (const listener of [...listeners]) listener()
  }

  const start = (ask: Ask, reach: AiReach): void => {
    const before = state.run
    apply({ type: ask, now: deps.now(), reach })
    const run = state.run
    if (run === null || run === before) return
    void converse(run.id, reach, false)
  }

  const isGoing = (runId: number): boolean => state.run?.id === runId

  /** Reads what this run looks at until told to end. A hub that says nothing costs nothing but the questions. */
  const watchHome = (runId: number): (() => Promise<HomeLooks | null>) => {
    const question = turnsToAsk(state).at(-1)?.text ?? ''
    const beganAt = deps.now()
    let shown = '[[],[]]'
    let watching = true
    const read = async (last: boolean): Promise<HomeLooks | null> => {
      const view = await deps.home().looks(question)
      // An older run of the same words is not this one; an answer that comes late says less than the last read.
      if (view === null || view.ageMs > deps.now() - beganAt || (!last && !watching)) return null
      const { looks, passedOver } = view
      // Who was passed over is said under the answer: what was heard before it ended is told again then.
      const news = JSON.stringify([looks, last ? passedOver : []])
      if (news !== shown) apply({ type: 'looked', runId, looks, passedOver, now: deps.now() })
      shown = news
      return view
    }
    const watch = async (): Promise<void> => {
      let pause = LOOKS_MS
      while (watching) {
        await deps.wait(pause)
        if (!watching) return
        const heard = await read(false)
        pause = heard === null ? Math.min(pause * 2, LOOKS_MOST_MS) : LOOKS_MS
      }
    }
    void watch()
    return () => {
      watching = false
      return read(true)
    }
  }

  /** A photo that is gone must not be named: the run would fail. `false`: nothing is left to ask, or it was stopped. */
  const withoutLost = async (runId: number): Promise<boolean> => {
    const ids = turnsToAsk(state).flatMap(({ images = [] }) => images)
    if (ids.length > 0) apply({ type: 'lost', ids: await deps.photos().gone(ids) })
    if (!isGoing(runId)) return false
    if (turnsToAsk(state).length > 0) return true
    apply({
      type: 'settled',
      runId,
      outcome: { status: 'error' },
      now: deps.now(),
      service: null,
    })
    return false
  }

  /** One run of the engine. `asked`: the person has already been asked about the home for this message. */
  const converse = async (runId: number, reach: AiReach, asked: boolean): Promise<void> => {
    if (turnsToAsk(state).some(({ images }) => images !== undefined) && !(await withoutLost(runId)))
      return
    if (reach !== 'device') {
      // The hub reads the home for a service online only for an app that can ask the person: asking first says so.
      const told = deps.home().looks(turnsToAsk(state).at(-1)?.text ?? '')
      // A model at home does not wait for it: it is sent before the question, for a service online that takes over.
      if (reach === 'hub-cloud') await told
      if (!isGoing(runId)) return
    }
    const lastLook = reach === 'device' ? null : watchHome(runId)
    const ai = deps.ai()
    const { conversation } = state
    const pick = state.run?.pick ?? 'auto'
    const started = ai.chat({
      ...(typeof ai.chatChoices === 'function'
        ? { conversation, choice: { chat: pickId(pick) } }
        : {}),
      instructions: CHAT_INSTRUCTIONS,
      turns: turnsToAsk(state),
      languages: deps.languages(),
      onProgress: (progress) => apply({ type: 'progress', runId, progress }),
    })
    current = started
    const outcome = await started.result
    const now = deps.now()
    const picked = pick === 'auto' ? null : pick.id
    const model = outcome.status === 'done' ? (outcome.answeredBy?.id ?? picked) : picked
    const went = outcome.status === 'done' ? outcome.reach : reach
    const service = went === 'hub-cloud' ? deps.service(model) : null
    // The kit has no word for "the hub needs a yes about the home": it says `error`, and the hub is asked why.
    if (outcome.status !== 'error' || lastLook === null) {
      apply({ type: 'settled', runId, outcome, now, service })
      await lastLook?.()
      return
    }
    const consent = (await lastLook())?.consent ?? null
    const answered = consent !== null && !asked && isGoing(runId) && (await askHome(runId, consent))
    if (!isGoing(runId)) return
    if (!answered) {
      apply({ type: 'settled', runId, outcome, now, service })
      return
    }
    apply({ type: 'resumed', runId, now: deps.now() })
    await converse(runId, reach, true)
  }

  /** Whether the hub has the person's answer: a yes and a no alike, each for these services only. */
  const askHome = async (runId: number, services: readonly HomeDestination[]): Promise<boolean> => {
    apply({ type: 'held', runId })
    const allow = await deps.askHome(services)
    // Stopped, or another chat meanwhile: an answer given to it lets nothing out.
    return isGoing(runId) && deps.home().answer(services, allow)
  }

  const askConsent = async (
    ask: Ask,
    requirement: AiRequirement,
    reach: AiReach,
  ): Promise<void> => {
    const { chatId } = state
    apply({ type: 'asking', asking: true })
    const answer = await deps.ai().requestConsent(requirement)
    // The chat that asked is gone: an agreement given to it sends nothing of another one.
    if (state.chatId !== chatId) return
    apply({ type: 'asking', asking: false })
    if (answer !== 'granted') return
    // Who answers may have changed while the person decided.
    const now = deps.ai().availability(requirement)
    start(ask, now.state === 'available' ? now.reach : reach)
  }

  const requirementOf = (turns: readonly AiChatTurn[], pick: ChatPick): AiChatRequirement =>
    chatRequirement(deps.ai(), {
      languages: deps.languages(),
      conversation: state.conversation,
      turns,
      pick,
    })

  const ask = (what: Ask): void => {
    if (state.run !== null || state.asking) return
    const pick = state.pick ?? deps.usual()
    if (pick === null) {
      apply({ type: 'noticed', notice: { kind: 'nobody' } })
      return
    }
    // From its first question on a chat keeps who it was given, whoever usually answers later.
    if (state.pick === null) apply({ type: 'picked', pick })
    const requirement = requirementOf(
      what === 'sent' ? turnsToSend(state) : turnsToAsk(state),
      pick,
    )
    // Asked at the tap: the shell looks again at an answer that has grown old.
    const availability = deps.ai().availability(requirement)
    if (availability.state === 'consent-needed') {
      void askConsent(what, requirement, availability.reach)
      return
    }
    if (availability.state !== 'available') {
      apply({ type: 'noticed', notice: { kind: 'nobody' } })
      return
    }
    const maxChars = availability.limits.maxInputChars - CHAT_INSTRUCTIONS.length
    // Older messages are left out by the shell; the last one alone must fit.
    if (what === 'sent' && state.draft.trim().length > maxChars) {
      apply({ type: 'noticed', notice: { kind: 'too-long', maxChars: Math.max(0, maxChars) } })
      return
    }
    start(what, availability.reach)
  }

  const choose = async (pick: ChatPick): Promise<void> => {
    if (state.asking) return
    const requirement = requirementOf(turnsToSend(state), pick)
    if (deps.ai().availability(requirement).state === 'consent-needed') {
      const { chatId } = state
      apply({ type: 'asking', asking: true })
      const answer = await deps.ai().requestConsent(requirement)
      if (state.chatId !== chatId) return
      apply({ type: 'asking', asking: false })
      if (answer !== 'granted') return
    }
    apply({ type: 'picked', pick })
  }

  const answerCard = async (token: string, confirm: boolean): Promise<void> => {
    if (cardOf(state, token)?.kind !== 'waiting') return
    apply({ type: 'answering', token, confirm })
    apply({ type: 'answered', token, result: await deps.home().change(token, confirm) })
  }

  /** Forgotten before the engine is told: its `cancelled` is nobody's. */
  const drop = (event: ChatEvent): void => {
    const run = current
    current = null
    apply(event)
    run?.cancel()
  }

  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    type: (text) => apply({ type: 'typed', text }),
    attach: (photos) => {
      if (photos.length > 0) apply({ type: 'photos', photos: [...state.photos, ...photos] })
    },
    detach: (id) => {
      apply({ type: 'photos', photos: state.photos.filter((photo) => photo.id !== id) })
      deps.photos().discard([id])
    },
    lost: (ids) => apply({ type: 'lost', ids }),
    notice: (notice) => apply({ type: 'noticed', notice }),
    send: () => {
      if (state.draft.trim() !== '' || state.photos.length > 0) ask('sent')
    },
    redo: () => {
      if (canRedo(state)) ask('redone')
    },
    answerCard: (token, confirm) => void answerCard(token, confirm),
    stop: () => drop({ type: 'stopped' }),
    renew: () => drop({ type: 'renewed', conversation: deps.newId() }),
    open: (chat) => drop({ type: 'opened', ...chat }),
    pick: (pick) => void choose(pick),
    leave: () => {
      const unsent = state.photos.map(({ id }) => id)
      drop({ type: 'renewed', conversation: deps.newId() })
      apply({ type: 'typed', text: '' })
      apply({ type: 'photos', photos: [] })
      if (unsent.length > 0) deps.photos().discard(unsent)
    },
  }
}
