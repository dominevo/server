/**
 * An app delivery names its media by hub artifact id (planning#1404): each media attachment
 * becomes `{ mediaType, artifactId, sizeBytes? }`, which the push renders as `<TYPE>:artifact:<id>`,
 * and the delivery is entered in the index with its owner and artifacts. A media attachment with
 * no artifact (the hub store could not take it) is left out and reported through `onLeftOut`.
 */
import {
  type DeliveryMediaItem,
  type DeliveryMediaKind,
  type NcDeliveryIndex,
  deliveryKindOf,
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
  readonly artifactId?: string
  readonly bytes?: Uint8Array
  readonly undrawn?: true
  readonly pending?: true
}

/** What a media attachment carries to the app: its artifact id, and its size when the bytes were in hand. */
interface NamedMedia {
  readonly mediaType: NamedAttachment['mediaType']
  readonly artifactId: string
  readonly sizeBytes?: number
  /** The app that draws the content does without it: see `AttachmentSchema.undrawn`. */
  readonly undrawn?: true
  /** The body is still being made: see `AttachmentSchema.pending`. */
  readonly pending?: true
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
  /** The review set this delivery's correction bar answers on; absent = none. */
  readonly reviewSetId?: string
  /** The frozen content this delivery's app area is drawn from; absent = none. */
  readonly contentId?: string
  /** The content asks: the delivery is kept for its whole day (see `DeliveryRegistration.asks`). */
  readonly asks?: boolean
  readonly notification: N
  readonly index: NcDeliveryIndex
  readonly onLeftOut: (kind: DeliveryMediaKind) => void
}): N {
  const attachments: (NamedAttachment | NamedMedia)[] = []
  const media: DeliveryMediaItem[] = []
  for (const attachment of input.notification.attachments ?? []) {
    const kind = deliveryKindOf(attachment.mediaType)
    if (kind === null) {
      attachments.push(attachment)
      continue
    }
    const artifactId = attachment.artifactId
    if (artifactId === undefined) {
      input.onLeftOut(kind)
      continue
    }
    media.push({ kind, artifactId })
    // The size is known only while the bytes are in hand.
    const sizeBytes = attachment.bytes?.byteLength
    attachments.push({
      mediaType: attachment.mediaType,
      artifactId,
      ...(sizeBytes === undefined ? {} : { sizeBytes }),
      ...(attachment.undrawn === true ? { undrawn: true } : {}),
      ...(attachment.pending === true ? { pending: true } : {}),
    })
  }
  input.index.register({
    deliveryId: input.deliveryId,
    ownerUserId: input.ownerUserId,
    cameraDeviceId: input.cameraDeviceId,
    media,
    ...(input.reviewSetId === undefined ? {} : { reviewSetId: input.reviewSetId }),
    ...(input.contentId === undefined ? {} : { contentId: input.contentId }),
    ...(input.asks === true ? { asks: true } : {}),
    actionCodes: (input.notification.actions ?? []).flatMap((action) => {
      const url = action.unlock?.url ?? action.url
      const code = url === undefined ? null : actionCodeOfUrl(url)
      return code === null ? [] : [code]
    }),
  })
  return { ...input.notification, attachments }
}
