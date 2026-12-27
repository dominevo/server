/**
 * The words of `POST /addon/ai/chat` (planning#1563): what a request may say and what an answer is
 * made of. The contract is frozen with the app that reads it; a new kind of line is a new `type`,
 * which a reader that does not know it ignores.
 */
import {
  type AiAssistChatDestination,
  type AiAssistFailure,
  AiAssistLanguageSchema,
  type AiAssistReach,
  AiAssistReachSchema,
} from '@dominevo/types'
import { z } from 'zod'

export const CHAT_PREFIX = 'chat'
/**
 * The app a chat's usage row names. A request carries no app id, so this is the route's own name
 * and not a claim about who called it.
 */
export const CHAT_APP_ID = 'chat'
export const CHAT_MAX_TURNS = 40
/** The app refuses longer instructions itself; past it the answer is `too-long`. */
export const CHAT_MAX_INSTRUCTIONS_CHARS = 20_000
/**
 * Four pictures of 2 MiB, which this version reads only to refuse them by name, plus the longest
 * text a policy can allow with every character escaped.
 */
export const CHAT_MAX_BODY_BYTES = 10 * 1024 * 1024
export const CHAT_PING_MS = 10_000
/** A socket that has taken nothing for this long belongs to nobody. */
export const CHAT_STALL_MS = 30_000
/** The longest one answer may take, from the dial to the last word: as long as the app waits. */
export const CHAT_TOTAL_MS = 600_000

const ChatTurnSchema = z
  .object({
    role: z.enum(['person', 'assistant']),
    text: z.string(),
    /** The names of the parts that hold this turn's pictures. */
    images: z.array(z.string().min(1).max(100)).max(100).optional(),
  })
  .strict()
export type ChatTurn = z.infer<typeof ChatTurnSchema>

/** Strict: a field the contract does not name refuses the request, never travels on. */
export const ChatRequestSchema = z
  .object({
    requestId: z.string().uuid(),
    /** What the app wants of the assistant. Sent to the model as untrusted data. */
    instructions: z.string().optional(),
    turns: z.array(ChatTurnSchema).min(1),
    languages: z.array(AiAssistLanguageSchema).min(1).max(8),
    maxOutputChars: z.number().int().positive().optional(),
    acceptedReach: AiAssistReachSchema,
    /** The destination the person agreed to, for a model online. */
    acceptedDestinationId: z.string().max(200).optional(),
    /** Reserved by the contract. Nothing reads it: a consent is `acceptedDestinationId`. */
    consent: z.unknown().optional(),
  })
  .strict()
  .refine((request) => request.turns.at(-1)?.role === 'person', {
    path: ['turns'],
    message: 'the last turn is the person’s',
  })
  .refine(
    (request) => request.turns.every((t) => t.role === 'person' || (t.images ?? []).length === 0),
    { path: ['turns'], message: 'only a turn of the person carries pictures' },
  )
export type ChatRequest = z.infer<typeof ChatRequestSchema>

export interface ChatUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

export interface ChatDone {
  readonly status: 'done'
  readonly truncated: boolean
  readonly reach: AiAssistReach
  /** Absent when the service reported none. */
  readonly usage?: ChatUsage
}

/** A chat goes to ONE destination: a refusal for want of consent names it. */
export interface ChatConsentNeeded extends AiAssistChatDestination {
  readonly status: 'consent-needed'
}

/**
 * The model asked to read the home and it is online: that is another yes, for the same destination,
 * given with `ai-assist.answerHomeConsent`. Nothing was read.
 */
export interface ChatHomeConsentNeeded extends AiAssistChatDestination {
  readonly status: 'home-consent-needed'
}

export type ChatFailure =
  | Exclude<AiAssistFailure, { readonly status: 'consent-needed' }>
  | ChatConsentNeeded
  | ChatHomeConsentNeeded
  | { readonly status: 'images-not-supported' }

export type ChatResult = ChatDone | ChatFailure

/** The words of a failure without `status`, which travels as `failure`. */
type FailureWords<F> = F extends { readonly status: infer S }
  ? Omit<F, 'status'> & { failure: S }
  : never

export type ChatErrorLine =
  | ({ readonly type: 'error' } & FailureWords<ChatFailure>)
  /** A body over the byte limit: it was not read, so no figure of the policy is what refused it. */
  | { readonly type: 'error'; readonly failure: 'too-long' }

export type ChatLine =
  | { readonly type: 'phase'; readonly phase: 'thinking' | 'writing' }
  | { readonly type: 'text'; readonly delta: string }
  | ({ readonly type: 'done' } & Omit<ChatDone, 'status'>)
  | { readonly type: 'ping' }
  | ChatErrorLine

export function errorLineOf(failure: ChatFailure): ChatErrorLine {
  switch (failure.status) {
    case 'refused':
      return { type: 'error', failure: failure.status, by: failure.by }
    case 'too-long':
      return { type: 'error', failure: failure.status, limits: failure.limits }
    case 'limit-reached':
      return {
        type: 'error',
        failure: failure.status,
        retryAfterMs: failure.retryAfterMs,
        ...(failure.limit !== undefined ? { limit: failure.limit } : {}),
      }
    case 'unavailable':
      return { type: 'error', failure: failure.status, reason: failure.reason }
    case 'consent-needed':
    case 'home-consent-needed':
      return {
        type: 'error',
        failure: failure.status,
        reach: failure.reach,
        destinationId: failure.destinationId,
        provider: failure.provider,
      }
    default:
      return { type: 'error', failure: failure.status }
  }
}

/** The status of a refusal that comes before any byte of an answer. */
export function httpStatusOf(failure: ChatFailure): 200 | 403 | 429 {
  if (failure.status === 'limit-reached') return 429
  if (failure.status === 'unavailable' && failure.reason === 'hub-not-permitted') return 403
  return 200
}
