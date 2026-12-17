import {
  type CapCaller,
  type GroupMessage,
  type GroupPost,
  type GroupPostMemberOutcome,
  type GroupSendSummary,
  type INotificationGroupsProvider,
  type IScopedLogger,
  NOTIFIER_GROUP_KIND,
  type Target,
} from '@dominevo/types'
import { groupError } from './group-errors.js'
import { groupPostNotification } from './group-post.js'
import type { GroupImageService } from './group-image.js'
import { GROUP_LOOK_PRESETS } from './group-presets.js'
import type { GroupPostStore } from './group-post-store.js'
import type { GroupSendLimiter } from './group-send-limiter.js'
import type { GroupDeliveryReport, MemberOutcome } from './group-notification-output.js'

export interface GroupPostsDeps {
  readonly groups: { readonly getById: (id: string) => Promise<Target | null> }
  readonly deliver: (
    group: Target,
    notification: ReturnType<typeof groupPostNotification>,
  ) => Promise<GroupDeliveryReport>
  readonly posts: GroupPostStore
  /** One burst per group. */
  readonly limiter: GroupSendLimiter
  /** One burst per sender, across every group. */
  readonly senderLimiter: GroupSendLimiter
  /** The look-image editor (S2.3c). */
  readonly images: GroupImageService
  readonly now: () => number
  readonly newId: () => string
  readonly logger: IScopedLogger
}

function memberOutcomeOf(outcome: MemberOutcome): GroupPostMemberOutcome {
  switch (outcome.status) {
    case 'sent':
    case 'pending':
      return { targetId: outcome.targetId, status: outcome.status }
    case 'skipped':
      return { targetId: outcome.targetId, status: 'skipped', detail: outcome.reason }
    case 'failed':
      return { targetId: outcome.targetId, status: 'failed', detail: outcome.error }
  }
}

function summaryOf(members: readonly GroupPostMemberOutcome[]): GroupSendSummary {
  const count = (status: GroupPostMemberOutcome['status']): number =>
    members.filter((member) => member.status === status).length
  return {
    sent: count('sent'),
    failed: count('failed'),
    skipped: count('skipped'),
    pending: count('pending'),
  }
}

/**
 * The `notification-groups` provider: the gate (an administrator, an existing enabled group), both
 * send limits, the fan-out through the group's own delivery and the record of the post.
 */
export function createNotificationGroupsProvider(
  deps: GroupPostsDeps,
): INotificationGroupsProvider {
  return {
    async post(input: {
      readonly groupId: string
      readonly message: GroupMessage
      readonly caller: CapCaller
    }): Promise<GroupSendSummary> {
      const { caller, groupId, message } = input
      if (!caller.isAdmin) {
        deps.logger.warn('notification group post refused: the caller is not an administrator', {
          meta: { groupId, by: caller.userId },
        })
        throw groupError('not-allowed')
      }
      const group = await deps.groups.getById(groupId)
      if (group === null || group.kind !== NOTIFIER_GROUP_KIND || !group.enabled) {
        deps.logger.warn('notification group post refused: no such enabled group', {
          meta: { groupId, by: caller.userId },
        })
        throw groupError('not-found')
      }
      const now = deps.now()
      const sender = deps.senderLimiter.admit(caller.userId, now)
      if (!sender.allowed) {
        deps.logger.warn('notification group post refused: the sender is rate limited', {
          meta: { groupId, by: caller.userId, retryAfterMs: sender.retryAfterMs },
        })
        throw groupError('rate-limited', Math.ceil(sender.retryAfterMs / 1000))
      }
      const admission = deps.limiter.admit(group.id, now)
      if (!admission.allowed) {
        deps.logger.warn('notification group post refused: rate limited', {
          meta: { groupId, by: caller.userId, retryAfterMs: admission.retryAfterMs },
        })
        throw groupError('rate-limited', Math.ceil(admission.retryAfterMs / 1000))
      }
      const id = deps.newId()
      const report = await deps.deliver(group, groupPostNotification(message, id))
      const members = report.outcomes.map(memberOutcomeOf)
      const post: GroupPost = {
        id,
        groupId: group.id,
        groupName: group.name,
        senderUserId: caller.userId,
        ...(message.title === undefined ? {} : { title: message.title }),
        body: message.body,
        priority: message.priority ?? 3,
        createdAt: now,
        members,
      }
      try {
        await deps.posts.put(post)
      } catch (err: unknown) {
        // The post went out; only its history row is lost, and that is said (D391).
        deps.logger.warn('notification group post delivered but its history row was not written', {
          meta: { groupId, postId: id, error: err instanceof Error ? err.message : String(err) },
        })
      }
      return summaryOf(members)
    },

    async history(input: {
      readonly groupId?: string | undefined
      readonly since?: number | undefined
      readonly until?: number | undefined
      readonly limit: number
      readonly caller?: CapCaller | undefined
    }): Promise<{ readonly posts: GroupPost[] }> {
      if (input.caller !== undefined && !input.caller.isAdmin) {
        deps.logger.warn('notification group history refused: the caller is not an administrator', {
          meta: { by: input.caller.userId },
        })
        throw groupError('not-allowed')
      }
      const posts = await deps.posts.read({
        groupId: input.groupId,
        since: input.since,
        until: input.until,
        limit: input.limit,
      })
      return { posts: [...posts] }
    },

    async presets() {
      return { presets: [...GROUP_LOOK_PRESETS] }
    },

    requestImageUpload: ({ groupId, caller }) => deps.images.requestUpload(groupId, caller),
    importImageUrl: ({ groupId, url, caller }) => deps.images.importUrl(groupId, url, caller),
    setImage: ({ groupId, artifactId, crop, caller }) =>
      deps.images.setImage(groupId, artifactId, crop, caller),
    setImageCrop: ({ groupId, crop, caller }) => deps.images.setCrop(groupId, crop, caller),
    setImageFromPreset: ({ groupId, presetId, caller }) =>
      deps.images.setFromPreset(groupId, presetId, caller),
    clearImage: ({ groupId, caller }) => deps.images.clear(groupId, caller),
  }
}
