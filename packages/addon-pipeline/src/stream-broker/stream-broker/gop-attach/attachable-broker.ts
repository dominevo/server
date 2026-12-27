import type { BrokerConsumerAttribution, IStreamBroker } from '@dominevo/types'
import type { GopAttachHandle, GopAttachHandlers } from './gop-attachment.js'

/** A broker a live picture can be attached to, and what it knows of its source without one. */
export interface AttachableBroker extends Pick<IStreamBroker, 'onSdpParameterSets'> {
  /** See `StreamBroker.attachFromCurrentGop`. */
  attachFromCurrentGop(
    handlers: GopAttachHandlers,
    attribution: BrokerConsumerAttribution,
  ): GopAttachHandle
  /** `undefined` until the source has been dialled once. */
  getStats(): { readonly codec?: string }
}
