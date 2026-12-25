/**
 * chat-session — the conversation and the assistant together, without a screen (planning#1563).
 *
 * The state changes at once, not at the next render: a second tap finds the first one's run or question already there.
 * Text goes out only from `send` and `redo`, each one a tap, and only to the engine the kit fixed; whatever it
 * answers is the answer, and nothing is asked again by itself.
 */
import type {
  AiAvailability,
  AiChatInput,
  AiChatResult,
  AiConsentAnswer,
  AiReach,
  AiRequirement,
  AiRun,
} from '@dominevo/viewer-kit'
import { CHAT_INSTRUCTIONS } from './chat-instructions.js'
import {
  type ChatEvent,
  type ChatState,
  canRedo,
  EMPTY_CHAT,
  reduceChat,
  turnsToAsk,
} from './chat-model.js'

/** What the chat uses of the kit's `useKitAi`. */
export interface ChatAi {
  availability(requirement: AiRequirement): AiAvailability
  requestConsent(requirement: AiRequirement): Promise<AiConsentAnswer>
  chat(input: AiChatInput): AiRun<AiChatResult>
}

export interface ChatSessionDeps {
  /** The assistant as it is now: the kit hands out another object when something changed. */
  readonly ai: () => ChatAi
  /** BCP 47 tags of the conversation. */
  readonly languages: () => readonly string[]
  readonly now: () => number
}

export interface ChatSession {
  readonly state: () => ChatState
  readonly subscribe: (listener: () => void) => () => void
  readonly type: (text: string) => void
  /** Only from a tap: it may open the shell's consent sheet. */
  readonly send: () => void
  /** Only from a tap. Asks the last question again; its answer is replaced. */
  readonly redo: () => void
  readonly stop: () => void
  /** Another chat. An answer being written is stopped. */
  readonly renew: () => void
  /** The app goes: the run is stopped and nothing is kept, the typed text included. */
  readonly leave: () => void
}

type Ask = 'sent' | 'redone'

export function chatRequirement(languages: readonly string[]): AiRequirement {
  return { task: 'chat', languages }
}

export function createChatSession(deps: ChatSessionDeps): ChatSession {
  let state = EMPTY_CHAT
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
    const started = deps.ai().chat({
      instructions: CHAT_INSTRUCTIONS,
      turns: turnsToAsk(state),
      languages: deps.languages(),
      onProgress: (progress) => apply({ type: 'progress', runId: run.id, progress }),
    })
    current = started
    void started.result.then((outcome) =>
      apply({ type: 'settled', runId: run.id, outcome, now: deps.now() }),
    )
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

  const ask = (what: Ask): void => {
    if (state.run !== null || state.asking) return
    const requirement = chatRequirement(deps.languages())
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
    send: () => {
      if (state.draft.trim() !== '') ask('sent')
    },
    redo: () => {
      if (canRedo(state)) ask('redone')
    },
    stop: () => drop({ type: 'stopped' }),
    renew: () => drop({ type: 'renewed' }),
    leave: () => {
      drop({ type: 'renewed' })
      apply({ type: 'typed', text: '' })
    },
  }
}
