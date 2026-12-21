/**
 * The attachment as it crosses to `notification-output` (planning#1404).
 *
 * Inside the centre a stored picture rides with its bytes (the confirm gate and the AI pass look
 * at it). On the wire it is the id alone: the notifier reads the body from the hub store, or
 * mints a link, per what its target takes — so the same bytes never travel a second time and no
 * signed link is minted for a target that does not need one.
 */
import type { NcNotificationAttachment } from './dispatcher.js'

export function toWireAttachment(attachment: NcNotificationAttachment): NcNotificationAttachment {
  if (attachment.artifactId === undefined) return attachment
  return {
    mediaType: attachment.mediaType,
    artifactId: attachment.artifactId,
    ...(attachment.mime !== undefined ? { mime: attachment.mime } : {}),
    ...(attachment.name !== undefined ? { name: attachment.name } : {}),
    ...(attachment.sizeBytes !== undefined
      ? { sizeBytes: attachment.sizeBytes }
      : attachment.bytes !== undefined
        ? { sizeBytes: attachment.bytes.byteLength }
        : {}),
  }
}
