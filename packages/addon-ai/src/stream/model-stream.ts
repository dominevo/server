/**
 * One streamed model call, from the dial to the last token: the run the test chat and the people's
 * chat share. It knows bounds and tokens and nothing else: no profile lookup, no wire, no wording,
 * no usage row. How it ended is a VALUE, one kind per remedy; the caller says it in its own words.
 *
 * Two promises a caller builds on:
 *
 * - **Nothing outlives the call.** The provider is given a signal of this run's own, aborted when
 *   the caller's is and also when the run returns for any other reason (a stalled stream, a caller
 *   that had enough). A return means the generation was told to stop.
 * - **An abort is answered at once**, whatever the provider does with it: every wait here races the
 *   caller's signal, so a slot is never held by a server that ignores a closed request.
 *
 * `onText` is awaited before the next token is pulled: a reader that is slow slows the model's
 * stream instead of filling memory.
 */
import type { LlmErrorCode } from '@dominevo/types'
import type { LlmReplay } from '../client/llm-client.js'

/** A function a model asked for. `input` is what it wrote: nothing has checked it. */
export interface LlmFunctionCall {
  readonly id: string
  readonly name: string
  readonly input: unknown
}

export interface AskedFunctions {
  readonly calls: readonly LlmFunctionCall[]
  /** What the model said while asking, to be sent back as it is. */
  readonly replay: LlmReplay
}

/** One frame off the provider's own stream, already normalised. */
export type StreamChunk =
  | { readonly kind: 'token'; readonly text: string }
  /** The model wants functions run before it goes on; it says so once, after its text. */
  | ({ readonly kind: 'calls' } & AskedFunctions)
  | {
      readonly kind: 'end'
      readonly inputTokens: number
      readonly outputTokens: number
      readonly truncated: boolean
    }
  /** The provider failed AFTER it had begun to answer. What came before is not a whole answer. */
  | { readonly kind: 'failed'; readonly code: LlmErrorCode; readonly message: string }

export type OpenStreamOutcome =
  | { readonly kind: 'open'; readonly chunks: AsyncIterable<StreamChunk> }
  /** The TCP handshake never completed — a black hole, a dead route, a box off. */
  | { readonly kind: 'connect-timeout'; readonly timeoutMs: number }
  /**
   * The endpoint ACCEPTED and then wrote no response headers inside the
   * first-token budget. Its own kind, because the remedy is the opposite one:
   * this is a model that has not finished loading, not an endpoint that is
   * down, and telling the operator to go check the base URL is what made the
   * live failure take two sessions to understand.
   */
  | { readonly kind: 'first-token-timeout'; readonly timeoutMs: number }
  /**
   * The provider answered and REFUSED — a 401, a 404, a 500. It carries its own
   * `LlmErrorCode` because a wrong api key and an endpoint that is down have
   * nothing in common except that neither produced tokens, and this surface
   * exists to tell an operator which one they have.
   */
  | { readonly kind: 'provider-error'; readonly code: LlmErrorCode; readonly message: string }
  /** The socket itself failed — refused, unreachable, unresolvable. */
  | { readonly kind: 'network'; readonly message: string }
  /** This profile's wire has no token stream here — fall back to one call. */
  | { readonly kind: 'unsupported' }

export interface OpenStreamOpts {
  readonly signal: AbortSignal
  /** The socket only. */
  readonly connectTimeoutMs: number
  /** Response headers AND the first token — one budget. */
  readonly firstTokenTimeoutMs: number
  /** Fired once the endpoint has accepted, i.e. when the wait stops being
   *  about the network and starts being about the model. */
  readonly onConnected: () => void
}

export interface ModelStreamBounds {
  readonly connectTimeoutMs: number
  readonly firstTokenTimeoutMs: number
  readonly idleTimeoutMs: number
}

export interface ModelStreamHooks {
  /** The endpoint accepted: from here the wait is for the model. */
  readonly onConnected?: () => void
  /** The provider's stream is open; the first token may still be to come. */
  readonly onOpen?: () => void
  readonly onFirstToken?: () => void
  /** `'stop'`: the caller has enough; the run ends as `stopped` and the model is told. */
  readonly onText: (text: string) => void | 'stop' | Promise<void | 'stop'>
}

export interface ModelStreamDeps {
  readonly open: (opts: OpenStreamOpts) => Promise<OpenStreamOutcome>
  readonly now: () => number
}

export type ModelStreamEnd =
  | {
      readonly kind: 'done'
      readonly inputTokens: number
      readonly outputTokens: number
      readonly truncated: boolean
      /** Present when the model did not finish but asked for functions. */
      readonly asked?: AskedFunctions
    }
  /** The caller's `onText` said it has enough. */
  | { readonly kind: 'stopped' }
  | { readonly kind: 'aborted'; readonly sawFirstToken: boolean }
  /** The stream ended cleanly having said nothing. */
  | { readonly kind: 'empty' }
  | { readonly kind: 'idle-timeout'; readonly timeoutMs: number }
  /** `remainingFirstTokenMs`: what is left of the budget for a caller that falls back to one call. */
  | { readonly kind: 'unsupported'; readonly remainingFirstTokenMs: number }
  | Exclude<OpenStreamOutcome, { readonly kind: 'open' } | { readonly kind: 'unsupported' }>

/** Race `promise` against a timer. */
export async function withDeadline<T>(
  promise: Promise<T>,
  ms: number,
): Promise<{ readonly timedOut: true } | { readonly timedOut: false; readonly value: T }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<{ readonly timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms)
    timer.unref?.()
  })
  try {
    return await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      expiry,
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

const ABORTED = Symbol('aborted')

/** Race `promise` against the caller leaving. A late rejection of the loser is nobody's news. */
async function unlessAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T | typeof ABORTED> {
  let leave: (() => void) | undefined
  const left = new Promise<typeof ABORTED>((resolve) => {
    leave = () => resolve(ABORTED)
    if (signal.aborted) leave()
    else signal.addEventListener('abort', leave, { once: true })
  })
  promise.catch(() => undefined)
  try {
    return await Promise.race([left, promise])
  } finally {
    if (leave !== undefined) signal.removeEventListener('abort', leave)
  }
}

export async function runModelStream(
  deps: ModelStreamDeps,
  bounds: ModelStreamBounds,
  hooks: ModelStreamHooks,
  signal: AbortSignal,
): Promise<ModelStreamEnd> {
  const own = new AbortController()
  try {
    return await streamOnce(deps, bounds, hooks, signal, AbortSignal.any([signal, own.signal]))
  } finally {
    own.abort()
  }
}

async function streamOnce(
  deps: ModelStreamDeps,
  bounds: ModelStreamBounds,
  hooks: ModelStreamHooks,
  signal: AbortSignal,
  providerSignal: AbortSignal,
): Promise<ModelStreamEnd> {
  let modelWaitStartedAt: number | null = null
  const opened = await unlessAborted(
    deps.open({
      signal: providerSignal,
      connectTimeoutMs: bounds.connectTimeoutMs,
      firstTokenTimeoutMs: bounds.firstTokenTimeoutMs,
      onConnected: () => {
        modelWaitStartedAt = deps.now()
        hooks.onConnected?.()
      },
    }),
    signal,
  )
  if (opened === ABORTED || signal.aborted) return { kind: 'aborted', sawFirstToken: false }

  /**
   * What is LEFT of the first-token budget. The response headers and the first token are one wait
   * spent two ways, so they draw on one budget: "up to N seconds" is then the whole truth.
   */
  const remainingFirstTokenMs = (): number =>
    modelWaitStartedAt === null
      ? bounds.firstTokenTimeoutMs
      : Math.max(1, bounds.firstTokenTimeoutMs - (deps.now() - modelWaitStartedAt))

  if (opened.kind === 'unsupported') {
    return { kind: 'unsupported', remainingFirstTokenMs: remainingFirstTokenMs() }
  }
  if (opened.kind !== 'open') return opened

  hooks.onOpen?.()
  const iterator = opened.chunks[Symbol.asyncIterator]()
  let sawFirstToken = false
  let asked: AskedFunctions | null = null
  let counts = { inputTokens: 0, outputTokens: 0, truncated: false }
  for (;;) {
    // THE BOUND SWITCHES AT THE FIRST TOKEN. Before it, we may be waiting on a model loading into
    // memory; after it, the model is demonstrably up and a gap is a stall.
    const budget = sawFirstToken ? bounds.idleTimeoutMs : remainingFirstTokenMs()
    const next = await unlessAborted(withDeadline(iterator.next(), budget), signal)
    if (next === ABORTED || signal.aborted) return { kind: 'aborted', sawFirstToken }
    if (next.timedOut) {
      return sawFirstToken
        ? { kind: 'idle-timeout', timeoutMs: bounds.idleTimeoutMs }
        : { kind: 'first-token-timeout', timeoutMs: bounds.firstTokenTimeoutMs }
    }
    if (next.value.done === true) break
    const chunk = next.value.value
    if (chunk.kind === 'failed') {
      return { kind: 'provider-error', code: chunk.code, message: chunk.message }
    }
    if (chunk.kind === 'end') {
      counts = {
        inputTokens: chunk.inputTokens,
        outputTokens: chunk.outputTokens,
        truncated: chunk.truncated,
      }
      continue
    }
    if (chunk.kind === 'calls') {
      asked = { calls: chunk.calls, replay: chunk.replay }
      // The model spoke: what is left to wait for is the end of its stream.
      sawFirstToken = true
      continue
    }
    if (!sawFirstToken) {
      sawFirstToken = true
      hooks.onFirstToken?.()
    }
    const said = await unlessAborted(Promise.resolve(hooks.onText(chunk.text)), signal)
    if (said === ABORTED) return { kind: 'aborted', sawFirstToken }
    if (said === 'stop') return { kind: 'stopped' }
  }
  if (!sawFirstToken) return { kind: 'empty' }
  return { kind: 'done', ...counts, ...(asked !== null ? { asked } : {}) }
}
