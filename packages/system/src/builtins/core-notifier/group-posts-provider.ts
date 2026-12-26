import {
  groupScopeOf,
  type ArtifactOwner,
  type Attachment,
  type ArtifactReadPolicy,
  type CarriedBlocks,
  carriedBlocks,
  type ClosedMoreWords,
  type CapCaller,
  GROUP_MAGIC_CODE_CALLER_ID,
  type GroupPostVia,
  type GroupMessage,
  type GroupPost,
  type GroupPostMemberOutcome,
  type GroupSendSummary,
  type INotificationGroupsProvider,
  type IScopedLogger,
  judgeNotificationBlocks,
  type NotificationBlocks,
  type NotificationClosedLines,
  type NotificationKeepContentInput,
  type NotificationKeepContentOutput,
  notificationBlocksClosed,
  notificationBlocksText,
  POST_BODY_MAX,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIER_GROUP_KIND,
  type Target,
} from '@dominevo/types'
import { mayActOnGroup, requireGroupAccess } from './group-access.js'
import type { OwnGroupsProvider } from './own-groups.js'
import type { OwnNotifiersProvider } from './own-notifiers.js'
import { groupError } from './group-errors.js'
import type { GroupMagicCodeService } from './group-magic-code.js'
import { groupPostNotification } from './group-post.js'
import type { GroupImageArtifactPorts, GroupImageService } from './group-image.js'
import { GROUP_LOOK_PRESETS } from './group-presets.js'
import type { GroupPostStore } from './group-post-store.js'
import type { GroupSendLimiter } from './group-send-limiter.js'
import type {
  GroupDeliverOptions,
  GroupDeliveryReport,
  MemberOutcome,
} from './group-notification-output.js'

export interface GroupPostsDeps {
  readonly groups: {
    readonly getById: (id: string) => Promise<Target | null>
    readonly list: () => Promise<readonly Target[]>
  }
  readonly deliver: (
    group: Target,
    notification: ReturnType<typeof groupPostNotification>,
    isTest: boolean,
    deadlineAt: number | undefined,
    options: GroupDeliverOptions,
  ) => Promise<GroupDeliveryReport>
  readonly posts: GroupPostStore
  /** One burst per group. */
  readonly limiter: GroupSendLimiter
  /** One burst per sender, across every group. */
  readonly senderLimiter: GroupSendLimiter
  /** The look-image editor (S2.3c). */
  readonly images: GroupImageService
  /** The group magic codes (S2.5). */
  readonly codes: GroupMagicCodeService
  /** The methods of a person's own groups and own notifiers (planning#1600). */
  readonly own: OwnGroupsProvider & OwnNotifiersProvider
  /**
   * Whether a user is still in the directory: `null` when that could not be read. A personal
   * group of a user who is gone stops posting (its magic code would otherwise outlive its owner);
   * a read that failed changes nothing (D49).
   */
  readonly ownerActive: (userId: string) => Promise<boolean | null>
  /** The artifact calls a post image makes: fetched once, then committed under the post. */
  readonly artifacts: GroupPostImagePorts
  /** Where the notification centre keeps what the app draws (`notification-send.keepContent`). */
  readonly keepContent: (
    input: NotificationKeepContentInput,
  ) => Promise<NotificationKeepContentOutput>
  /** The closing line of blocks with more rows than fit, in the hub's language. */
  readonly moreWords: () => Promise<GroupPostMoreWords>
  readonly now: () => number
  readonly newId: () => string
  readonly logger: IScopedLogger
}

/** How the rows left out are counted: at the end of the whole text, and of the closed one. */
export interface GroupPostMoreWords {
  /** With `{{count}}` for the number. */
  readonly text: string
  readonly closed: ClosedMoreWords
}

interface JudgedPost {
  readonly message: GroupMessage
  readonly blocks?: NotificationBlocks
  /** The same for the members that draw nothing. */
  readonly carried?: CarriedBlocks
  /** Only for a body the hub worded. */
  readonly closed?: NotificationClosedLines
}

/** How long a post waits for its drawing to be kept before it goes with its text. */
export const GROUP_POST_CONTENT_TIMEOUT_MS = 5_000

/** The owner record of one post's image: one artifact per post, so no post deletes another's. */
export const GROUP_POST_IMAGE_OWNER_KIND = 'notifier-group-post-image'
const POST_IMAGE_READ: ArtifactReadPolicy = { kind: 'signed-in' }

export type GroupPostImagePorts = Pick<GroupImageArtifactPorts, 'importUrl' | 'setOwned'>

function memberOutcomeOf(
  outcome: MemberOutcome,
  refs: ReadonlyMap<string, string>,
): GroupPostMemberOutcome {
  const ref = refs.get(outcome.targetId)
  const own = ref === undefined ? {} : { ref }
  switch (outcome.status) {
    case 'sent':
    case 'pending':
      return { targetId: outcome.targetId, status: outcome.status, ...own }
    case 'skipped':
      return { targetId: outcome.targetId, status: 'skipped', detail: outcome.reason }
    case 'failed':
      return { targetId: outcome.targetId, status: 'failed', detail: outcome.error, ...own }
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
 * The `notification-groups` provider: the gate (an administrator or the owner, an existing enabled group), both
 * send limits, the fan-out through the group's own delivery and the record of the post.
 */
function postImageOwner(postId: string): ArtifactOwner {
  return { addonId: NOTIFIER_GROUP_ADDON_ID, kind: GROUP_POST_IMAGE_OWNER_KIND, recordId: postId }
}

export function createNotificationGroupsProvider(
  deps: GroupPostsDeps,
): INotificationGroupsProvider {
  /**
   * Fetch the post's image once and keep it. A refusal throws `image-refused` BEFORE anything is
   * delivered, so a refused image leaves no history row either.
   */
  async function importPostImage(
    groupId: string,
    postId: string,
    message: GroupMessage,
    sender: string,
  ): Promise<{ readonly artifactId: string; readonly attachment: Attachment } | null> {
    if (message.imageUrl === undefined) return null
    const owner = postImageOwner(postId)
    const fetched = await deps.artifacts.importUrl({
      owner,
      read: POST_IMAGE_READ,
      url: message.imageUrl,
    })
    if (!fetched.ok) {
      deps.logger.warn('notification group post refused: the image was not accepted', {
        meta: { groupId, by: sender, reason: fetched.reason, detail: fetched.detail },
      })
      throw groupError('image-refused', 0, fetched.reason)
    }
    const committed = await deps.artifacts.setOwned({ owner, ids: [fetched.artifact.id] })
    if (committed.skipped.length > 0) {
      deps.logger.warn('notification group post refused: the image could not be kept', {
        meta: { groupId, by: sender, skipped: committed.skipped },
      })
      throw groupError('image-refused', 0, 'unknown-source')
    }
    return {
      artifactId: fetched.artifact.id,
      attachment: {
        mediaType: 'image',
        url: `/addon/artifacts/a/${fetched.artifact.id}`,
        mime: fetched.artifact.mime,
        sizeBytes: fetched.artifact.sizeBytes,
      },
    }
  }

  async function releasePostImage(
    groupId: string,
    postId: string,
    artifactId: string,
  ): Promise<void> {
    try {
      await deps.artifacts.setOwned({ owner: postImageOwner(postId), ids: [] })
    } catch (err: unknown) {
      deps.logger.warn('notification group post failed and its image could not be released', {
        meta: {
          groupId,
          postId,
          artifactId,
          error: err instanceof Error ? err.message : String(err),
        },
      })
    }
  }

  /**
   * The post's blocks, judged before anything is fetched or delivered, and its message as every
   * member that does not draw them reads it. A refusal names what is wrong and where.
   */
  async function judgePostBlocks(
    groupId: string,
    given: GroupMessage,
    sender: string,
  ): Promise<JudgedPost> {
    if (given.blocks === undefined) return { message: given }
    const judged = judgeNotificationBlocks(given.blocks)
    if (!judged.ok) {
      const detail =
        judged.detail === undefined ? judged.reason : `${judged.reason}: ${judged.detail}`
      deps.logger.warn('notification group post refused: its blocks were not accepted', {
        meta: { groupId, by: sender, reason: 'blocks-refused', detail },
      })
      throw groupError('blocks-refused', 0, detail)
    }
    const { blocks, whole } = judged
    const more = await deps.moreWords()
    if (given.body.trim() !== '') {
      return {
        message: given,
        blocks,
        carried: carriedBlocks(blocks, { more: more.text, body: 'own' }),
      }
    }
    return {
      carried: carriedBlocks(blocks, { more: more.text, body: 'said' }),
      message: { ...given, body: notificationBlocksText(blocks, POST_BODY_MAX, more.text) },
      blocks,
      // A drawing with something cut or left out never stands for the text.
      ...(whole ? { closed: notificationBlocksClosed(blocks, more.closed) } : {}),
    }
  }

  /** Keeps the drawing in the notification centre; `false` (logged) = the push goes with its text. */
  function contentKeeper(
    groupId: string,
    postId: string,
    blocks: NotificationBlocks,
  ): NonNullable<GroupDeliverOptions['keepContent']> {
    return async (refs) => {
      const lost = (reason: string): false => {
        deps.logger.warn('notification group post goes without its drawing', {
          tags: { groupId },
          meta: { groupId, postId, reason },
        })
        return false
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), GROUP_POST_CONTENT_TIMEOUT_MS)
      })
      try {
        const kept = await Promise.race([
          deps.keepContent({
            deliveryId: postId,
            blocks,
            refs: refs.map(({ ref, ownerUserId }) => ({ ref, ownerUserId })),
          }),
          late,
        ])
        if (kept === null) return lost('timeout')
        return kept.ok ? true : lost(kept.reason)
      } catch (err: unknown) {
        return lost(err instanceof Error ? err.message : String(err))
      } finally {
        clearTimeout(timer)
      }
    }
  }

  return {
    async post(input: {
      readonly groupId?: string | undefined
      readonly magicCode?: string | undefined
      readonly message: GroupMessage
      readonly caller: CapCaller
    }): Promise<GroupSendSummary> {
      const { caller } = input
      let groupId: string
      let via: GroupPostVia
      if (input.magicCode !== undefined) {
        // A magic code is honoured only for the hub's public route (it stamps this caller); a
        // signed-in caller who sends one is refused without the code being looked at.
        if (caller.userId !== GROUP_MAGIC_CODE_CALLER_ID) {
          deps.logger.warn(
            'notification group post refused: a magic code from a signed-in caller',
            {
              meta: { by: caller.userId },
            },
          )
          throw groupError('not-allowed')
        }
        const resolved = await deps.codes.resolve(input.magicCode)
        if (resolved === null) {
          deps.logger.warn('notification group post refused: the magic code names no group')
          throw groupError('bad-code')
        }
        groupId = resolved
        via = 'magic-code'
      } else {
        if (input.groupId === undefined) throw groupError('not-found')
        groupId = input.groupId
        // Derived, never taken from the input: only the hub route stamps `viaToken`.
        via = caller.viaToken === true ? 'token' : 'session'
      }
      const sender = via === 'magic-code' ? `magic-code:${groupId}` : caller.userId
      // A magic code is the proof of the group it names; every other post is gated by who asks.
      const group =
        via === 'magic-code'
          ? await deps.groups.getById(groupId)
          : await requireGroupAccess(deps, groupId, caller, 'post')
      if (group === null || group.kind !== NOTIFIER_GROUP_KIND || !group.enabled) {
        deps.logger.warn('notification group post refused: no such enabled group', {
          meta: { groupId, by: sender, via },
        })
        throw groupError('not-found')
      }
      const scope = groupScopeOf(group.config)
      if (scope.personal && scope.ownerUserId !== null) {
        if ((await deps.ownerActive(scope.ownerUserId)) === false) {
          deps.logger.warn('notification group post refused: the owner is deleted or disabled', {
            tags: { groupId },
            meta: { groupId, by: sender, via, owner: scope.ownerUserId },
          })
          throw groupError('not-found')
        }
      }
      const now = deps.now()
      const senderVerdict = deps.senderLimiter.admit(sender, now)
      if (!senderVerdict.allowed) {
        deps.logger.warn('notification group post refused: the sender is rate limited', {
          meta: { groupId, by: sender, via, retryAfterMs: senderVerdict.retryAfterMs },
        })
        throw groupError('rate-limited', Math.ceil(senderVerdict.retryAfterMs / 1000))
      }
      const admission = deps.limiter.admit(group.id, now)
      if (!admission.allowed) {
        deps.logger.warn('notification group post refused: rate limited', {
          meta: { groupId, by: sender, via, retryAfterMs: admission.retryAfterMs },
        })
        throw groupError('rate-limited', Math.ceil(admission.retryAfterMs / 1000))
      }
      const id = deps.newId()
      const drawn = await judgePostBlocks(groupId, input.message, sender)
      const message = drawn.message
      const image = await importPostImage(groupId, id, message, sender)
      const base = {
        id,
        groupId: group.id,
        groupName: group.name,
        senderUserId: via === 'magic-code' ? 'magic-code' : caller.userId,
        ...(message.title === undefined ? {} : { title: message.title }),
        body: message.body,
        priority: message.priority ?? 3,
        createdAt: now,
        via,
        ...(image === null ? {} : { imageArtifactId: image.artifactId }),
      } satisfies Omit<GroupPost, 'members'>
      // The references are kept BEFORE any push leaves, outcome not yet known (`pending`): a restart
      // or a failed save after the push never leaves a reference nothing resolves. If this save
      // fails the push goes out without `open`.
      let provisional = false
      let report: Awaited<ReturnType<GroupPostsDeps['deliver']>>
      try {
        report = await deps.deliver(
          group,
          groupPostNotification(message, id, image?.attachment, drawn.closed, drawn.carried),
          false,
          undefined,
          {
            openInApp: true,
            beforePush: async (refs) => {
              await deps.posts.put({
                ...base,
                members: refs.map(
                  (entry): GroupPostMemberOutcome => ({
                    targetId: entry.targetId,
                    status: 'pending',
                    ref: entry.ref,
                  }),
                ),
              })
              provisional = true
            },
            ...(drawn.blocks === undefined
              ? {}
              : { keepContent: contentKeeper(groupId, id, drawn.blocks) }),
          },
        )
      } catch (err: unknown) {
        // Nothing went out and no row is written: the image kept for this post would be an orphan.
        if (provisional) await deps.posts.remove(id).catch(() => undefined)
        if (image !== null) await releasePostImage(groupId, id, image.artifactId)
        throw err
      }
      const refs = new Map(report.refs.map((entry) => [entry.targetId, entry.ref]))
      const members = report.outcomes.map((outcome) => memberOutcomeOf(outcome, refs))
      const post: GroupPost = { ...base, members }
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
      const { caller } = input
      // No caller is the system's own read (an addon's); an administrator reads every group's posts.
      if (caller === undefined || caller.isAdmin) {
        const posts = await deps.posts.read({
          groupId: input.groupId,
          since: input.since,
          until: input.until,
          limit: input.limit,
        })
        return { posts: [...posts] }
      }
      // An owner reads the posts of their own groups only: one group, or all of theirs.
      const own =
        input.groupId !== undefined
          ? [(await requireGroupAccess(deps, input.groupId, caller, 'history')).id]
          : (await deps.groups.list())
              .filter((group) => mayActOnGroup(caller, group))
              .map((group) => group.id)
      const posts = await deps.posts.read({
        groupIds: new Set(own),
        since: input.since,
        until: input.until,
        limit: input.limit,
      })
      return { posts: [...posts] }
    },

    async presets() {
      return { presets: [...GROUP_LOOK_PRESETS] }
    },

    revealMagicCode: ({ groupId, caller }) => deps.codes.reveal(groupId, caller),
    rotateMagicCode: ({ groupId, caller }) => deps.codes.rotate(groupId, caller),
    revokeMagicCode: ({ groupId, caller }) => deps.codes.revoke(groupId, caller),

    requestImageUpload: ({ groupId, caller }) => deps.images.requestUpload(groupId, caller),
    importImageUrl: ({ groupId, url, caller }) => deps.images.importUrl(groupId, url, caller),
    setImage: ({ groupId, artifactId, crop, caller }) =>
      deps.images.setImage(groupId, artifactId, crop, caller),
    setImageCrop: ({ groupId, crop, caller }) => deps.images.setCrop(groupId, crop, caller),
    clearImage: ({ groupId, caller }) => deps.images.clear(groupId, caller),

    ...deps.own,
  }
}
