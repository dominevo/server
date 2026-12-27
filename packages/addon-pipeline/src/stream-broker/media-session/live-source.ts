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
    }
  | { readonly ok: false; readonly refusal: OpenRefusal }

/**
 * Who judges an `open` and finds its picture: the right to the camera, the quality, what the device
 * can play. The session asks once per `open` and knows none of it.
 */
export interface LiveOpener {
  /**
   * Holds nothing until `attach` is called: the page may have closed the stream meanwhile, and then
   * nobody calls it. `onWaking` tells the page that the camera is being woken.
   */
  open(request: LiveOpenRequest, onWaking: () => void): Promise<LiveOpening>
}
