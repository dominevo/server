import {
  type Attachment,
  audienceOfTarget,
  bucketIdOfTarget,
  type INotificationOutputProvider,
  type IScopedLogger,
  legacySystemBucketRoute,
  NOTIFICATION_CATEGORY_SPECS,
  NOTIFICATION_META_GROUP_ID,
  type Notification,
  type NotificationBucket,
  type PreparedAttachment,
  prepareNotification,
  type RecipientTarget,
  type SendResult,
} from '@dominevo/types'
import type { PhoneMutes } from './phone-mutes.js'
import type { BucketDeliveryReport } from '../buckets/bucket-fanout.js'
import type { PushSendResult } from '../push/personal-push-service.js'
import type { BucketPushIdentity } from '../push/push-payload.js'
import {
  deviceIdOfAppTarget,
  dominevoAppTargetKind,
  dominevoBucketTargetKind,
} from './app-target-kind.js'

/** What the provider needs of the push service. */
export interface AppNotificationOutputPorts {
  readonly addonId: string
  readonly logger: IScopedLogger
  send(
    deviceId: number,
    notification: Notification,
    face?: BucketPushIdentity,
  ): Promise<PushSendResult>
  /** The phones' mutes; absent = nobody muted anything. */
  readonly mutes?: PhoneMutes
  /** The bucket targets; absent when the addon contributes none. */
  readonly buckets?: {
    get(bucketId: string): Promise<NotificationBucket | null>
    deliver(target: RecipientTarget, notification: Notification): Promise<BucketDeliveryReport>
  }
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
    case 'push-lost':
    case 'refused':
    case 'not-sendable':
    case 'failed':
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
  }
}

export function buildAppNotificationOutput(
  ports: AppNotificationOutputPorts,
): INotificationOutputProvider {
  const descriptor = dominevoAppTargetKind(ports.addonId)
  const bucketDescriptor = dominevoBucketTargetKind(ports.addonId)

  /** A bucket is one push per phone of every recipient; its members come back on the result. */
  async function dispatchBucket(
    resolve: (buckets: NonNullable<AppNotificationOutputPorts['buckets']>) => Promise<{
      readonly target: RecipientTarget
      readonly category?: Notification['category']
    } | null>,
    unknown: string,
    raw: Notification,
  ): Promise<SendResult> {
    const buckets = ports.buckets
    if (buckets === undefined) return { success: false, error: `Unknown bucket '${unknown}'` }
    const resolved = await resolve(buckets)
    if (resolved === null) return { success: false, error: `Unknown bucket '${unknown}'` }
    const prepared = prepareNotification(bucketDescriptor.caps, raw)
    const notification: Notification = {
      ...raw,
      ...(resolved.category === undefined ? {} : { category: resolved.category }),
      attachments: prepared.attachments.map(forwardedAttachment),
    }
    const report = await buckets.deliver(resolved.target, notification)
    return {
      success: report.success,
      ...(report.error === undefined ? {} : { error: report.error }),
      members: [...report.members],
      renderedAs: prepared.renderedAs,
    }
  }

  async function dispatch(targetId: string, raw: Notification): Promise<SendResult> {
    const audience = audienceOfTarget(targetId)
    if (audience !== null) {
      return dispatchBucket(async () => ({ target: { audience } }), targetId, raw)
    }
    const bucketId = bucketIdOfTarget(targetId)
    if (bucketId !== null) {
      // A row queued on an old system id still lands: the id stands for an audience and a category.
      const route = legacySystemBucketRoute(bucketId)
      if (route !== null) {
        return dispatchBucket(
          async () => ({
            target: { audience: route.audience },
            category: raw.category ?? route.category,
          }),
          bucketId,
          raw,
        )
      }
      return dispatchBucket(
        async (buckets) => {
          const bucket = await buckets.get(bucketId)
          return bucket === null ? null : { target: bucket }
        },
        bucketId,
        raw,
      )
    }
    const deviceId = deviceIdOfAppTarget(targetId)
    if (deviceId === null) return { success: false, error: `Unknown target '${targetId}'` }
    const prepared = prepareNotification(descriptor.caps, raw)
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
      const face: BucketPushIdentity | undefined =
        raw.face === undefined
          ? undefined
          : {
              id: raw.face.id,
              name: raw.face.name,
              ...(raw.face.glyph === undefined ? {} : { glyph: raw.face.glyph }),
              ...(raw.face.image === undefined ? {} : { image: raw.face.image }),
              color: raw.face.color,
            }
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
    listTargetKinds: async () =>
      ports.buckets === undefined ? [descriptor] : [descriptor, bucketDescriptor],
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
