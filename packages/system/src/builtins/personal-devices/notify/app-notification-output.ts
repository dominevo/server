import {
  type Attachment,
  type INotificationOutputProvider,
  type IScopedLogger,
  NOTIFICATION_CATEGORY_SPECS,
  NOTIFICATION_META_GROUP_ID,
  type Notification,
  type PreparedAttachment,
  prepareNotification,
  type SendResult,
} from '@dominevo/types'
import type { PhoneMutes } from './phone-mutes.js'
import type { PushSendResult } from '../push/personal-push-service.js'
import { type PushFace, pushFaceOf } from '../push/push-payload.js'
import { deviceIdOfAppTarget, dominevoAppTargetKind } from './app-target-kind.js'

/** What the provider needs of the push service. */
export interface AppNotificationOutputPorts {
  readonly addonId: string
  readonly logger: IScopedLogger
  send(deviceId: number, notification: Notification, face?: PushFace): Promise<PushSendResult>
  /** The phones' mutes; absent = nobody muted anything. */
  readonly mutes?: PhoneMutes
}

/**
 * What a phone may mute a push by: the id of the group that sent it, else the id of its category.
 * A push of neither is not muteable (a test, a call).
 */
export function muteScopeOf(notification: Notification): string | null {
  const groupId = notification.metadata?.[NOTIFICATION_META_GROUP_ID]
  if (typeof groupId === 'string' && groupId !== '') return groupId
  return notification.category === undefined
    ? null
    : NOTIFICATION_CATEGORY_SPECS[notification.category].id
}

export const APP_TARGET_TEST_NOTIFICATION: Notification = {
  title: 'Dominevo',
  body: 'This is a Dominevo test notification.',
  format: 'text',
  priority: 3,
}

/** Everything but `sent` is a failure that names its status and reason. */
export function sendResultOf(result: PushSendResult): SendResult {
  switch (result.status) {
    case 'sent':
      return { success: true }
    case 'failed':
      return {
        success: false,
        error: `${result.status}: ${result.reason}`,
        ...(result.neverLeft === true ? { neverLeft: true as const } : {}),
      }
    case 'push-lost':
    case 'refused':
    case 'not-sendable':
      return { success: false, error: `${result.status}: ${result.reason}` }
    case 'rate-limited':
      return { success: false, error: 'rate-limited' }
    case 'no-registration':
    case 'relay-disabled':
      return { success: false, error: result.status }
  }
}

/** The `notification-output` provider of the `dominevo-app` kind: the owner of the credential also sends. */
/**
 * What the push builder gets of one prepared attachment: its kind and how the phone reaches it.
 * A media the notification centre stored travels by `artifactId` alone, with no url (planning#1404),
 * so dropping the id here sent the phone only the live entries: every still and GIF vanished.
 * The bytes stay behind; the phone fetches the body with its own credential.
 */
function forwardedAttachment(a: PreparedAttachment): Attachment {
  return {
    mediaType: a.mediaType,
    ...(a.url === undefined ? {} : { url: a.url }),
    ...(a.artifactId === undefined ? {} : { artifactId: a.artifactId }),
    ...(a.sizeBytes === undefined ? {} : { sizeBytes: a.sizeBytes }),
    ...(a.undrawn === true ? { undrawn: true } : {}),
    ...(a.pending === true ? { pending: true } : {}),
  }
}

export function buildAppNotificationOutput(
  ports: AppNotificationOutputPorts,
): INotificationOutputProvider {
  const descriptor = dominevoAppTargetKind(ports.addonId)

  async function dispatch(targetId: string, raw: Notification): Promise<SendResult> {
    const deviceId = deviceIdOfAppTarget(targetId)
    if (deviceId === null) return { success: false, error: `Unknown target '${targetId}'` }
    const prepared = prepareNotification(descriptor.caps, raw, { takesPending: true })
    // What the kind does not declare (gif, video, live) was dropped by `prepare`; the rest is kept.
    const notification: Notification = {
      ...raw,
      attachments: prepared.attachments.map(forwardedAttachment),
    }
    if (prepared.renderedAs.dropped.length > 0) {
      ports.logger.info('dominevo-app push: the kind does not carry some of the notification', {
        tags: { deviceId },
        meta: { dropped: prepared.renderedAs.dropped },
      })
    }
    const scopeId = muteScopeOf(raw)
    const mute = scopeId === null ? undefined : ports.mutes?.readAt(deviceId, scopeId)
    if (mute?.muted === true) {
      ports.logger.info('dominevo-app push skipped: the phone muted this group or category', {
        tags: { deviceId },
        meta: { scopeId, mutedUntil: mute.until },
      })
      return { success: true, skipped: 'recipient-muted', renderedAs: prepared.renderedAs }
    }
    try {
      // A group puts its own face on what it fans out: the push is filed under the group.
      const face = raw.face === undefined ? undefined : pushFaceOf(raw.face)
      const result = sendResultOf(await ports.send(deviceId, notification, face))
      return { ...result, renderedAs: prepared.renderedAs }
    } catch (err: unknown) {
      ports.logger.warn('dominevo-app push threw', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        renderedAs: prepared.renderedAs,
      }
    }
  }

  return {
    listTargetKinds: async () => [descriptor],
    discoverTargets: async () => [],
    probeTargetConfig: async ({ kind }) => ({
      ok: false,
      resolvedUrl: '',
      error: `Kind '${kind}' does not support credential probing`,
    }),
    send: ({ targetId, notification }) => dispatch(targetId, notification),
    testTarget: ({ targetId, sample }) =>
      dispatch(targetId, sample ?? APP_TARGET_TEST_NOTIFICATION),
  }
}
