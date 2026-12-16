/**
 * An app delivery names its media by delivery id (planning#1285 S3): each media attachment
 * becomes the path `media/<deliveryId>/<kind>[/<n>]` the phone fetches with its device
 * credential, and the delivery is entered in the index with its owner and artifacts. A media
 * attachment whose artifact is unknown (no signed link was minted, so none is on the shelf) is
 * left out and reported through `onLeftOut`.
 */
import { artifactIdOfUrl } from './artifact-url.js'
import {
  type DeliveryMediaItem,
  type DeliveryMediaKind,
  type NcDeliveryIndex,
  deliveryKindOf,
  deliveryMediaPaths,
} from './delivery-index.js'

interface NamedAttachment {
  readonly mediaType: 'image' | 'gif' | 'video' | 'audio' | 'live-grant'
  readonly url?: string
}

export function nameMediaByDelivery<
  N extends { readonly attachments?: readonly (NamedAttachment & object)[] },
>(input: {
  readonly deliveryId: string
  readonly ownerUserId: string
  readonly cameraDeviceId: number
  readonly notification: N
  readonly index: NcDeliveryIndex
  readonly onLeftOut: (kind: DeliveryMediaKind) => void
}): N {
  const kept: NamedAttachment[] = []
  const kinds: DeliveryMediaKind[] = []
  const media: DeliveryMediaItem[] = []
  for (const attachment of input.notification.attachments ?? []) {
    const kind = deliveryKindOf(attachment.mediaType)
    if (kind === null) {
      kept.push(attachment)
      continue
    }
    const artifactId = attachment.url === undefined ? null : artifactIdOfUrl(attachment.url)
    if (artifactId === null) {
      input.onLeftOut(kind)
      continue
    }
    kinds.push(kind)
    media.push({ kind, artifactId })
    kept.push(attachment)
  }
  const paths = deliveryMediaPaths(input.deliveryId, kinds)
  let next = 0
  const attachments = kept.map((attachment): NamedAttachment => {
    if (deliveryKindOf(attachment.mediaType) === null) return attachment
    const url = paths[next]
    next += 1
    return { mediaType: attachment.mediaType, ...(url === undefined ? {} : { url }) }
  })
  input.index.register({
    deliveryId: input.deliveryId,
    ownerUserId: input.ownerUserId,
    cameraDeviceId: input.cameraDeviceId,
    media,
  })
  return { ...input.notification, attachments }
}
