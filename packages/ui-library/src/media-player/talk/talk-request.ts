/** The talk session of the hub: asked for by the page, judged here. */
import type { MediaRefusalWord } from '@dominevo/types/media-protocol'
import type { TalkRefusal } from './talk-news'

export interface TalkSessionAsk {
  /** The numeric device id. */
  readonly camera: number
  /** `null`: a new session. Else go on with this one, and open no other. */
  readonly sid: string | null
  /** Nobody waits for the answer any more. */
  readonly signal: AbortSignal
}

export type TalkSessionAnswer =
  | { readonly ok: true; readonly sid: string }
  | {
      readonly ok: false
      /** Of the answer. `null`: there was none. */
      readonly status: number | null
      /** The word of the hub. */
      readonly reason: string | null
      readonly retryAfterS: number | null
    }

/**
 * `POST /addon/stream-broker/talk/<camera>/session`, with `?sid=` when there is one, as the login whose
 * ticket opened the connection. `talkSessionAnswerOf` reads the response. One that fails may throw.
 */
export type AskForTalkSession = (ask: TalkSessionAsk) => Promise<TalkSessionAnswer>

const NO_ANSWER: TalkSessionAnswer = { ok: false, status: null, reason: null, retryAfterS: null }

const fieldOf = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? Reflect.get(body, name) : undefined

export async function talkSessionAnswerOf(response: Response): Promise<TalkSessionAnswer> {
  const { ok, status } = response
  // A refusal of the hub in front of the talk plane has no body.
  const body: unknown = await response.json().catch(() => null)
  const sid = fieldOf(body, 'sid')
  if (ok && typeof sid === 'string' && sid !== '') return { ok: true, sid }
  const reason = fieldOf(body, 'reason')
  const retryAfterS = fieldOf(body, 'retryAfterS')
  return {
    ok: false,
    status,
    reason: typeof reason === 'string' ? reason : null,
    retryAfterS: typeof retryAfterS === 'number' ? retryAfterS : null,
  }
}

interface AskLimits {
  readonly ms: number
  readonly signal: AbortSignal
}

/** One request, which is over after `ms` whatever the page does. It never rejects. */
export async function asked(
  ask: AskForTalkSession,
  { camera, sid, ms, signal }: Omit<TalkSessionAsk, 'signal'> & AskLimits,
): Promise<TalkSessionAnswer> {
  const late = new AbortController()
  const giveUp = (): void => late.abort()
  const timer = setTimeout(giveUp, ms)
  signal.addEventListener('abort', giveUp)
  if (signal.aborted) giveUp()
  try {
    const given = new Promise<TalkSessionAnswer>((resolve) => {
      if (late.signal.aborted) return resolve(NO_ANSWER)
      late.signal.addEventListener('abort', () => resolve(NO_ANSWER), { once: true })
    })
    return await Promise.race([ask({ camera, sid, signal: late.signal }), given])
  } catch {
    // No answer is an answer: what went wrong on the way is the page's to log.
    return NO_ANSWER
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', giveUp)
  }
}

type Refused = Extract<TalkSessionAnswer, { ok: false }>

export const isBusy = ({ status, reason }: Refused): boolean => status === 409 || reason === 'busy'

/** The request will not be granted again, however often it is repeated. */
export const isOver = ({ status }: Refused): boolean =>
  status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429

export const isNoRight = ({ status, reason }: Refused): boolean =>
  reason !== 'session-gone' && (status === 401 || status === 403 || status === 404)

/** For the log. */
export const wordOf = ({ status, reason }: Refused): string =>
  reason ?? (status === null ? 'no answer' : `status ${String(status)}`)

export function refusalOf(refused: Refused): TalkRefusal {
  const { status, reason } = refused
  if (isBusy(refused)) return 'busy'
  if (reason === 'talk-unsupported') return 'camera'
  if (reason === 'battery-asleep' || reason === 'battery-unavailable') return 'camera-asleep'
  if (isNoRight(refused)) return 'no-right'
  return status === null ? 'no-answer' : 'failed'
}

/** The hub said no to `talk.start`. */
export function refusalOfWord(reason: MediaRefusalWord): TalkRefusal {
  switch (reason) {
    case 'busy':
      return 'busy'
    case 'talk-unsupported':
      return 'camera'
    case 'not-found':
    case 'scope':
    case 'revoked':
      return 'no-right'
    case 'battery-asleep':
    case 'battery-unavailable':
      return 'camera-asleep'
    default:
      return 'failed'
  }
}
