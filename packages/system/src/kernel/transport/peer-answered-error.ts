import type { ErrorI18nPayload, TranslationParams } from '@dominevo/types'
import { ErrorI18nPayloadSchema } from '@dominevo/types/addon'
import { Errors } from 'moleculer'

/**
 * An error the FAR END of a channel answered with.
 *
 * The request was delivered, a handler ran, and it said no — typically a
 * provider refusing by throwing ("No home preset configured for this
 * camera"). That is an application answer, and it must reach the caller as
 * the provider's own sentence. A transport failure (channel closed, request
 * timed out, no child) is a plain `Error` and nobody answered it.
 *
 * `CapRouteResolver.dispatch` keys on this class: it used to wrap EVERY
 * non-routing throw as `CapRouteError{reason:'transport-failed'}`, so an
 * operator pressing PTZ Home was told the node was "not routable" when the
 * node had answered (2026-09-25, device 3836).
 */
/**
 * The `type` a Moleculer error carries when the agent forwarded a child's
 * ANSWER (a provider refusal) rather than failing to deliver. Moleculer
 * regenerates a remote error as a plain `Error` with `type`/`code`/`data`
 * copied over, so a class check cannot survive the hop; this marker does.
 */
export const PEER_ANSWERED_WIRE_TYPE = 'PEER_ANSWERED'

/** The agent-side half: a child's answer, as the Moleculer error the hub recognises. */
export function peerAnswerToWire(answer: PeerAnsweredError): Errors.MoleculerError {
  return new Errors.MoleculerError(
    answer.message,
    422,
    PEER_ANSWERED_WIRE_TYPE,
    answer.i18nCode !== undefined
      ? { i18n: { code: answer.i18nCode, params: answer.i18nParams } }
      : undefined,
  )
}

/** The answer a hub-side Moleculer rejection carries, or `null` for any other failure. */
export function peerAnswerFromWire(err: unknown): PeerAnsweredError | null {
  if (err instanceof PeerAnsweredError) return err
  if (!(err instanceof Error) || !('type' in err) || err.type !== PEER_ANSWERED_WIRE_TYPE) {
    return null
  }
  const data: unknown = 'data' in err ? err.data : undefined
  const raw = typeof data === 'object' && data !== null && 'i18n' in data ? data.i18n : undefined
  const parsed = ErrorI18nPayloadSchema.safeParse(raw)
  return new PeerAnsweredError(err.message, parsed.success ? parsed.data : undefined)
}

export class PeerAnsweredError extends Error {
  /** The far end's stable error code (D863), carried so the hub can translate it. */
  readonly i18nCode: string | undefined
  readonly i18nParams: TranslationParams | undefined

  constructor(message: string, i18n?: ErrorI18nPayload) {
    super(message)
    this.name = 'PeerAnsweredError'
    this.i18nCode = i18n?.code
    this.i18nParams = i18n?.params
  }
}
