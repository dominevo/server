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

/** The code of a rule button: the grant id, the last path segment of its link (query dropped). */
export function actionCodeOfUrl(url: string): string | null {
  const path = url.split('?')[0] ?? ''
  const last = path
    .split('/')
    .filter((segment) => segment.length > 0)
    .pop()
  if (last === undefined) return null
  try {
    return decodeURIComponent(last)
  } catch {
    return null
  }
}

interface NamedAttachment {
  readonly mediaType: 'image' | 'gif' | 'video' | 'audio' | 'live-grant' | 'controls-grant'
  readonly url?: string
  readonly bytes?: Uint8Array
}

/** What a media attachment carries to the app: its path, and its size when the bytes were in hand. */
interface NamedMedia {
  readonly mediaType: NamedAttachment['mediaType']
  readonly url?: string
  readonly sizeBytes?: number
}

export function nameMediaByDelivery<
  N extends {
    readonly attachments?: readonly (NamedAttachment & object)[]
    readonly actions?: readonly {
      readonly url?: string
      readonly unlock?: { readonly url: string }
    }[]
  },
>(input: {
  readonly deliveryId: string
  readonly ownerUserId: string
  readonly cameraDeviceId: number
  readonly notification: N
  readonly index: NcDeliveryIndex
  readonly onLeftOut: (kind: DeliveryMediaKind) => void
}): N {
  const kept: NamedAttachment[] = []
  const sizes: (number | undefined)[] = []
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
    // The size is known only while the bytes are in hand; a link the centre never held stays unknown.
    sizes.push(attachment.bytes?.byteLength)
    kept.push(attachment)
  }
  const paths = deliveryMediaPaths(input.deliveryId, kinds)
  let next = 0
  const attachments = kept.map((attachment): NamedAttachment | NamedMedia => {
    if (deliveryKindOf(attachment.mediaType) === null) return attachment
    const url = paths[next]
    const sizeBytes = sizes[next]
    next += 1
    return {
      mediaType: attachment.mediaType,
      ...(url === undefined ? {} : { url }),
      ...(sizeBytes === undefined ? {} : { sizeBytes }),
    }
  })
  input.index.register({
    deliveryId: input.deliveryId,
    ownerUserId: input.ownerUserId,
    cameraDeviceId: input.cameraDeviceId,
    media,
    actionCodes: (input.notification.actions ?? []).flatMap((action) => {
      const url = action.unlock?.url ?? action.url
      const code = url === undefined ? null : actionCodeOfUrl(url)
      return code === null ? [] : [code]
    }),
  })
  return { ...input.notification, attachments }
}
