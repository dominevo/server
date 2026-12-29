/**
 * The ONE picture the AI confirm is asked about.
 *
 * It is the picture the notification carries, except when that is one picture per camera (D1321):
 * the question is about the scene, and a condition such as "at most one person" has no answer on one
 * camera at a time. All of them are then judged as their mosaic, the picture a recipient that takes
 * one is shown, so every target of an event is judged on the same picture.
 *
 * No picture is `null`, never another choice: whether that delivers belongs to the rule's policy.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { NcConfirmGateInput } from './confirm-gate.js'
import type { NcBuiltNotification } from './dispatcher.js'
import type { NcOutboxEntry } from './outbox.js'
import { mosaicRowOf } from './recipient-pictures.js'

export type NcConfirmImage = NonNullable<NcConfirmGateInput['image']>

export interface NcConfirmPictureHost {
  readonly logger: IScopedLogger
  /** The still a row's own media ladder resolves, or null. */
  readonly stillOf: (entry: NcOutboxEntry) => Promise<NcConfirmImage | null>
}

export async function confirmPictureOf(
  host: NcConfirmPictureHost,
  entry: NcOutboxEntry,
  built: Pick<NcBuiltNotification, 'notification' | 'cameraPictures'>,
): Promise<NcConfirmImage | null> {
  const mosaicRow = built.cameraPictures > 1 ? mosaicRowOf(entry) : null
  if (mosaicRow === null) return carriedPicture(built.notification)
  const mosaic = await host.stillOf(mosaicRow)
  if (mosaic === null) {
    host.logger.info('confirm check goes without a picture: the mosaic of the cameras has none', {
      tags: { deviceId: entry.deviceId },
      meta: { ruleId: entry.ruleId, eventId: entry.recordId, cameras: built.cameraPictures },
    })
    return null
  }
  return { bytes: mosaic.bytes, mime: mosaic.mime }
}

/** BYTES, specifically: an attachment may be a URL the centre never held, and a link is not judged. */
function carriedPicture(notification: NcBuiltNotification['notification']): NcConfirmImage | null {
  const image = notification.attachments?.find(
    (a) => a.mediaType === 'image' && a.bytes !== undefined && a.bytes.byteLength > 0,
  )
  return image?.bytes === undefined
    ? null
    : { bytes: image.bytes, mime: image.mime ?? 'image/jpeg' }
}
