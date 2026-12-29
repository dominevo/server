/**
 * The words of `POST /addon/ai/chat` (planning#1563): what a request may say and what an answer is
 * made of. The contract is frozen with the app that reads it; a new kind of line is a new `type`,
 * which a reader that does not know it ignores.
 */
import {
  AI_ASSIST_MAX_OFFERED_DESTINATIONS,
  AiAssistDestinationMarkSchema,
  type AiAssistFailure,
  type AiAssistHomeLeftOut,
  AiAssistLanguageSchema,
  AiAssistModelIdSchema,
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
 * Four pictures of 2 MiB, plus the longest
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
    /**
     * The app's own id of the conversation, the same for each of its requests. Opaque: the hub keeps
     * no conversation, and neither logs it nor sends it to a model.
     */
    conversation: z.string().min(1).max(200).optional(),
    /** What the app wants of the assistant. Sent to the model as untrusted data. */
    instructions: z.string().optional(),
    turns: z.array(ChatTurnSchema).min(1),
    languages: z.array(AiAssistLanguageSchema).min(1).max(8),
    maxOutputChars: z.number().int().positive().optional(),
    /** The model the person picked, by its id in the offer. Absent = Automatic. */
    model: AiAssistModelIdSchema.optional(),
    /** `hub-local` keeps the run in the house whatever else was accepted. Absent = what is named below. */
    acceptedReach: AiAssistReachSchema.optional(),
    /** The destinations online the person said yes to, each with the mark they were shown. */
    accepted: z
      .array(AiAssistDestinationMarkSchema)
      .max(AI_ASSIST_MAX_OFFERED_DESTINATIONS)
      .optional(),
    /** The same for the pictures in the turns: only when the yes covers every one of them. */
    acceptedImages: z
      .array(AiAssistDestinationMarkSchema)
      .max(AI_ASSIST_MAX_OFFERED_DESTINATIONS)
      .optional(),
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
  /** Who answered, whoever was asked for. */
  readonly model: ChatModelName
  /** Absent when the service reported none. */
  readonly usage?: ChatUsage
  /** Why the home was left out of the answer; absent = it was not. */
  readonly homeLeftOut?: AiAssistHomeLeftOut
}

export interface ChatModelName {
  readonly id: string
  readonly label: string
}

/**
 * A consent that is missing names what it is `for`. With `home`, the model asked to read the home
 * and it is online: that yes is given with `ai-assist.answerHomeConsent`, and nothing was read.
 */
export type ChatFailure = AiAssistFailure | { readonly status: 'images-not-supported' }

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
        ...(failure.reason !== undefined
          ? { reason: failure.reason, retryAt: failure.retryAt ?? null }
          : {}),
      }
    case 'unavailable':
      return { type: 'error', failure: failure.status, reason: failure.reason }
    case 'consent-needed':
      return {
        type: 'error',
        failure: failure.status,
        reach: failure.reach,
        for: failure.for,
        destinations: failure.destinations,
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
