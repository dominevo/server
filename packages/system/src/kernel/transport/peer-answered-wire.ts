import type { ErrorI18nPayload } from '@dominevo/types'
import { ErrorI18nPayloadSchema } from '@dominevo/types/addon'
import { PeerAnsweredError } from './peer-answered-error.js'

// Kept apart from peer-answered-error.ts (which socket-channel loads in the
// runner), and free of any `moleculer` value import: the transport barrel
// re-exports this file, and a value import of the CJS `moleculer` package would
// bundle all of Moleculer into the addon runner (D28, +9 MB heap).

/**
 * The `type` a Moleculer error carries when the agent forwarded a child's
 * ANSWER (a provider refusal) rather than failing to deliver. Moleculer
 * regenerates a remote error as a plain `Error` with `type`/`code`/`data`
 * copied over, so a class check cannot survive the hop; this marker does.
 */
export const PEER_ANSWERED_WIRE_TYPE = 'PEER_ANSWERED' as const

/** The i18n payload a wire answer carries in `data`. */
export interface PeerAnswerWireData {
  readonly i18n: ErrorI18nPayload
}

/**
 * A child's answer in the shape Moleculer serialises across nodes: its
 * transit copies `name`, `message`, `code`, `type`, `data` and `retryable` of
 * any thrown error, so no Moleculer class is needed to carry the marker.
 */
export class PeerAnswerWireError extends Error {
  readonly code: number = 422
  readonly type: typeof PEER_ANSWERED_WIRE_TYPE = PEER_ANSWERED_WIRE_TYPE
  readonly retryable: boolean = false
  readonly data: PeerAnswerWireData | undefined

  constructor(message: string, data: PeerAnswerWireData | undefined) {
    super(message)
    this.name = 'PeerAnswerWireError'
    this.data = data
  }
}

/** The agent-side half: a child's answer, as the wire error the hub recognises. */
export function peerAnswerToWire(answer: PeerAnsweredError): PeerAnswerWireError {
  return new PeerAnswerWireError(
    answer.message,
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
