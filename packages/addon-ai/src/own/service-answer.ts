/**
 * What a service says about a person's key (planning#1699), told by its answer and never repeated.
 * A service's own error text often holds part of the key, so it is read here and goes no further:
 * what leaves is one of three words, and a body the hub wrote.
 */
import { namesFunctions } from '../assist/chat-run.js'
import { type AnswerHeaders, momentFrom } from '../quota/answer-headers.js'

export type ServiceVerdict =
  /** The key itself was refused. */
  | { readonly kind: 'key' }
  /** The account has used up what it may; `until` = when the service said it is back. */
  | { readonly kind: 'quota'; readonly until: number | null }
  /** Anything else: it says nothing about the key or the account. */
  | { readonly kind: 'other' }

const NAMES_THE_KEY =
  /\bx?-?api[ _-]?key\b|api_key|\bauthentication[ _]?error\b|\bunauthenticated\b|\binvalid (?:authentication|credentials?|token)\b/i
/** Two services answer a wrong key with a 400. */
const SAYS_KEY_IS_WRONG =
  /api[ _]?key not valid|api_key_invalid|\b(?:incorrect|invalid) api[ _-]?key\b/i
const NAMES_A_QUOTA =
  /insufficient[ _](?:quota|balance|credits?|funds)|exceeded your current quota|credit balance|\bbilling\b|spend(?:ing)?[ _]limit|usage[ _]limits?|monthly[ _](?:spending[ _])?limit|used all available credits|out of credits|per[ _-]?day|\bRPD\b|\bTPD\b/i
const PER_DAY = /per[ _-]?day|\bRPD\b|\bTPD\b/i
const PER_MINUTE = /per[ _-]?min(?:ute)?|\bRPM\b|\bTPM\b/i
/** "You will regain access on 2026-01-01 at 00:00 UTC." */
const BACK_ON = /regain access on (\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2}) UTC/i

/** A quota, and not the pace of a minute: that is over sooner than anybody could read it. */
function namesQuota(body: string): boolean {
  if (!NAMES_A_QUOTA.test(body)) return false
  return PER_DAY.test(body) || !PER_MINUTE.test(body)
}

function untilOf(body: string, headers: AnswerHeaders, now: number): number | null {
  const [, day, time] = BACK_ON.exec(body) ?? []
  if (day !== undefined && time !== undefined) return momentFrom(`${day}T${time}:00Z`, now)
  const asked = Object.entries(headers).find(([name]) => name.toLowerCase() === 'retry-after')
  return asked === undefined ? null : momentFrom(asked[1], now)
}

/** A timeout and a 5xx never come here with a word about the key: they are `other`. */
export function verdictOf(
  status: number,
  body: string,
  headers: AnswerHeaders,
  now: number,
): ServiceVerdict {
  if (status === 401) return { kind: 'key' }
  if (status === 402) return { kind: 'quota', until: untilOf(body, headers, now) }
  const refuses = status === 400 || status === 403 || status === 429
  if (!refuses) return { kind: 'other' }
  if (namesQuota(body)) return { kind: 'quota', until: untilOf(body, headers, now) }
  if (status === 403 && NAMES_THE_KEY.test(body)) return { kind: 'key' }
  if (status === 400 && SAYS_KEY_IS_WRONG.test(body)) return { kind: 'key' }
  return { kind: 'other' }
}

/** More than any error a service writes; the rest is not read. */
const MAX_ERROR_CHARS = 64 * 1024

async function errorTextOf(response: Response): Promise<string> {
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  try {
    while (text.length < MAX_ERROR_CHARS) {
      const { done, value } = await reader.read()
      if (done) return text
      text += decoder.decode(value, { stream: true })
    }
    await reader.cancel()
  } catch {
    // Cut half way: what arrived is what there is to read.
  }
  return text
}

/** What the rest of the hub reads in place of the service's words. */
function neutralBody(text: string): string {
  const message = namesFunctions(text)
    ? 'the service takes no functions'
    : 'the service refused the request'
  return JSON.stringify({ error: { message, type: 'refused' } })
}

export interface ServiceFetchDeps {
  /** The one address a request with the key may go to. */
  readonly baseUrl: string
  readonly now: () => number
  /** Every answer that is not a success. */
  readonly refused: (verdict: ServiceVerdict) => void
  readonly fetchImpl?: typeof fetch
}

function addressOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input
  return input instanceof URL ? input.href : input.url
}

/**
 * `fetch`, for a request that carries a person's key: to the service's own address and nowhere
 * else, no redirect followed, and an error's text read here and replaced.
 */
export function serviceFetch(deps: ServiceFetchDeps): typeof fetch {
  const base = new URL(deps.baseUrl)
  const send = deps.fetchImpl ?? fetch
  return async (input, init) => {
    const url = new URL(addressOf(input))
    const inside = url.origin === base.origin && url.pathname.startsWith(`${base.pathname}/`)
    if (!inside) throw new Error('the request is not for the service of this account')
    const response = await send(input, { ...init, redirect: 'error' })
    if (response.ok) return response
    const text = await errorTextOf(response)
    const headers = Object.fromEntries(response.headers.entries())
    deps.refused(verdictOf(response.status, text, headers, deps.now()))
    return new Response(neutralBody(text), {
      status: response.status,
      headers: { 'content-type': 'application/json' },
    })
  }
}
