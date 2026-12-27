import type { HubMessage, MediaRefusalWord, PageMessage } from '@dominevo/types'
import type {
  GopAttachHandle,
  GopAttachHandlers,
} from '../stream-broker/gop-attach/gop-attachment.js'

export type OpenRequest = Extract<PageMessage, { t: 'open' }>
type Opened = Extract<HubMessage, { t: 'opened' }>
type Refused = Extract<HubMessage, { t: 'refused' }>

/** An `open` of a live picture. */
export interface LiveOpenRequest extends OpenRequest {
  readonly start: Extract<OpenRequest['start'], { kind: 'live' }>
}

/** What the page is told about the camera and the picture it gets. */
export type OpenedFacts = Omit<Opened, 't' | 'stream'>

export interface OpenRefusal extends Pick<Refused, 'codec' | 'wakeable' | 'retryAfterS'> {
  readonly reason: MediaRefusalWord
  /** Take the view to the other transport. */
  readonly fallback: boolean
}

export type LiveOpening =
  | {
      readonly ok: true
      readonly opened: OpenedFacts
      /** `StreamBroker.attachFromCurrentGop` of the picture served, with who is asking. */
      attach(handlers: GopAttachHandlers): GopAttachHandle
      /** Nobody will attach: what was prepared for it can go. */
      release(): void
    }
  | { readonly ok: false; readonly refusal: OpenRefusal }

/**
 * Who finds the picture of an `open` that was admitted ({@link StreamGate}): the quality, the camera
 * that sleeps, what the device can play. The session asks once per `open` and knows none of it.
 */
export interface LiveOpener {
  /**
   * Exactly one of `attach` and `release` is called on what it answers. `onWaking` tells the page that
   * the camera is being woken. `signal` aborts when nobody waits any more: the page closed the
   * stream, the connection ended, or the time for it is over. The opener then stops where it is.
   */
  open(request: LiveOpenRequest, onWaking: () => void, signal: AbortSignal): Promise<LiveOpening>
}
