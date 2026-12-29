/**
 * The viewer between the Chat app and the hub's route, for specs: what the app's `useKitAi` does with a chat that the
 * hub answers. It sends what the viewer sends and hands on what the viewer hands on, over the REAL route.
 *
 * It follows the viewer's own reader (`src/plugins/kit-ai-hub-chat-wire.ts` and `kit-ai-hub-chat.ts` there), also in what
 * that one leaves out: which limit was reached does not come through, only how long it lasts. The switch over the
 * route's failures has no default on purpose: a new word on the hub does not compile until it is decided here.
 */

import type {
  AiAssistAvailability,
  AiAssistChat,
  AiAssistDestinationMark,
  CapCaller,
} from '@dominevo/types'
import type {
  AiAvailability,
  AiChatInput,
  AiChatResult,
  AiConsentAnswer,
  AiDone,
  AiFailure,
  AiLimits,
  AiRun,
} from '@dominevo/viewer-kit'
import { isNewTo } from '../../assist/automatic.js'
import type { ChatErrorLine, ChatLine } from '../../assist/chat-contract.js'
import type { ChatAi } from '../../rn-app/chat-session.js'
import { ALICE, requestId } from './assist-world.js'
import { type ChatRequestBody, type ChatWorld, markOf } from './chat-world.js'

export function limitsOf(chat: AiAssistChat): AiLimits {
  return {
    contextTokens: null,
    maxInputChars: chat.maxTotalChars,
    maxOutputChars: chat.maxOutputChars,
    maxBatch: 1,
  }
}

/** A failure of the route, in the words an app gets. */
export function failureForApp(line: ChatErrorLine, own: AiLimits): AiFailure {
  switch (line.failure) {
    case 'cancelled':
    case 'busy':
    case 'error':
    case 'invalid-output':
      return { status: line.failure }
    case 'refused':
      return { status: 'refused', by: line.by }
    case 'too-long':
      return { status: 'too-long', limits: own }
    case 'limit-reached':
      return { status: 'limit-reached', retryAfterMs: line.retryAfterMs }
    case 'consent-needed':
      // About the home, the app reads what it is about with `getChatLooks`.
      return line.for === 'home'
        ? { status: 'error' }
        : { status: 'consent-needed', reach: line.reach }
    case 'images-not-supported':
      return { status: 'unavailable', reason: 'images-not-supported' }
    case 'unavailable':
      // The app never names a model here, and a model that runs on a node never answers a chat.
      return line.reason === 'model-not-available' || line.reason === 'model-preparing'
        ? { status: 'error' }
        : { status: 'unavailable', reason: line.reason }
  }
}

/** One line of an answer. The specs that use it read only what the route wrote. */
export function lineOf(text: string): ChatLine {
  const line: ChatLine = JSON.parse(text)
  return line
}

export class HubKit implements ChatAi {
  /** The bodies that were sent, as the route got them. */
  readonly sent: ChatRequestBody[] = []
  /** Every line the route wrote, as it came. */
  readonly lines: ChatLine[] = []
  private hub: AiAssistAvailability = { state: 'unknown' }
  private agreedTo: readonly AiAssistDestinationMark[] = []

  constructor(
    private readonly world: ChatWorld,
    /** The headers the hub writes for whoever asks. */
    public headers?: Readonly<Record<string, string>>,
  ) {}

  /** What the viewer does at the start, and after an answer that said the hub had changed. */
  async read(caller: CapCaller = ALICE): Promise<void> {
    this.hub = await this.world.w.provider.getAvailability({ caller })
  }

  private get offer(): AiAssistChat | null {
    return this.hub.state === 'available' ? (this.hub.chat ?? null) : null
  }

  availability = (): AiAvailability => {
    const { hub, offer } = this
    if (hub.state !== 'available') return hub
    if (offer === null) return { state: 'unavailable', reason: 'not-supported' }
    const [first] = offer.text
    if (first === undefined) return { state: 'unavailable', reason: 'hub-not-configured' }
    const { reach } = first
    if (isNewTo(first, this.agreedTo)) return { state: 'consent-needed', reach }
    return {
      state: 'available',
      reach,
      limits: limitsOf(offer),
      capabilities: { structured: 'validated', incremental: true, offline: false, images: null },
    }
  }

  requestConsent = async (): Promise<AiConsentAnswer> => {
    this.agreedTo = (this.offer?.text ?? []).map(markOf)
    return 'granted'
  }

  chat = (input: AiChatInput): AiRun<AiChatResult> => {
    const closing = new AbortController()
    let stop: (outcome: AiFailure) => void = () => undefined
    const stopped = new Promise<AiFailure>((resolve) => {
      stop = resolve
    })
    return {
      result: Promise.race([stopped, this.run(input, closing.signal)]),
      cancel: () => {
        stop({ status: 'cancelled' })
        closing.abort()
      },
    }
  }

  private async run(
    input: AiChatInput,
    signal: AbortSignal,
  ): Promise<AiDone<AiChatResult> | AiFailure> {
    const { offer } = this
    if (offer === null) return { status: 'unavailable', reason: 'not-supported' }
    const request: ChatRequestBody = {
      requestId: requestId(),
      ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
      turns: input.turns.map(({ role, text }) => ({ role, text })),
      languages: input.languages,
      maxOutputChars: offer.maxOutputChars,
      acceptedReach: 'hub-cloud',
      accepted: this.agreedTo,
    }
    this.sent.push(request)
    try {
      const { headers } = this
      const response = await this.world.post({
        request,
        signal,
        ...(headers === undefined ? {} : { headers }),
      })
      if (response.status === 401) return { status: 'unavailable', reason: 'hub-session-renewing' }
      return await this.follow(response, input, limitsOf(offer))
    } catch {
      return { status: 'unavailable', reason: 'hub-unreachable' }
    }
  }

  private async follow(
    response: Response,
    { onProgress }: AiChatInput,
    limits: AiLimits,
  ): Promise<AiDone<AiChatResult> | AiFailure> {
    const decoder = new TextDecoder()
    let rest = ''
    let text = ''
    for await (const piece of response.body ?? []) {
      const parts = (rest + decoder.decode(piece, { stream: true })).split('\n')
      rest = parts.pop() ?? ''
      for (const part of parts) {
        const line = lineOf(part)
        this.lines.push(line)
        if (line.type === 'text') {
          text += line.delta
          onProgress({ phase: 'writing', text })
        }
        if (line.type === 'done') {
          const { truncated, reach } = line
          return { status: 'done', reach, text, truncated, droppedTurns: 0 }
        }
        if (line.type === 'error') return failureForApp(line, limits)
      }
    }
    return { status: 'unavailable', reason: 'hub-unreachable' }
  }
}
