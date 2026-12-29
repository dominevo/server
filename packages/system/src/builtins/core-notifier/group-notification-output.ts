/**
 * The `notification-output` provider of the `group` kind: a send to a group is one send per member.
 *
 * Both senders reach a group with no change, because both address a target by `(addonId, targetId)`
 * read from the instances of `notification-output`: the notification center's `resolveTarget` and the
 * automation `sendToExportedTarget`. The group only has to be one of those instances.
 *
 * Rules: fan-out goes through `ctx.api.notificationOutput.send` (the `sendToMember` port); a member
 * that is itself a group is refused (`nested-group`); every skip is logged with its reason and the
 * group's tags (D391); a retry re-sends only the members that failed (the ledger); a test press bypasses that ledger.
 * A member with `onlyIfUndelivered` is a fallback: tried only when none of the
 * members it names was delivered in the same send.
 * `SendResult.members` carries every member's outcome.
 */
import {
  decideOpenTarget,
  mintDeliveryRef,
  type NotificationOpen,
  type AlarmState,
  clampToCaps,
  decideMember,
  DOMINEVO_APP_TARGET_KIND,
  errMsg,
  escalationNeeded,
  type GroupMember,
  type GroupMemberOutcome,
  type GroupSkipReason,
  groupFaceOf,
  groupMembersOf,
  groupScopeOf,
  type GroupScope,
  hostTimeZone,
  type INotificationOutputProvider,
  type IScopedLogger,
  NOTIFICATION_META_GROUP_ID,
  NOTIFICATION_META_BARRED_MEMBERS,
  NOTIFICATION_META_STOPPED_MEMBERS,
  NOTIFICATION_META_RETRY_MEMBERS,
  NOTIFIER_GROUP_KIND,
  type Notification,
  type NotificationFace,
  type NotificationTargetRef,
  type NotificationTargetStore,
  barredMembersOf,
  stoppedMembersOf,
  retryMembersOf,
  type SendResult,
  type SiteModesReading,
  shapeForMember,
  siteOfModes,
  type Target,
  type TargetKind,
  type TargetKindCaps,
  type TimeSite,
} from '@dominevo/types'
import { DEFAULT_UDS_REQUEST_TIMEOUT_MS } from '../../kernel/transport/socket-channel.js'
import { groupTargetKind } from './group-descriptor.js'
import { MemberLedger } from './member-ledger.js'

/** Head-room a group keeps under its caller's request bound to answer, report and log. */
export const GROUP_ANSWER_MARGIN_MS = 15_000

/**
 * How long one member may run before the group stops waiting for it. `notification-output.send` names
 * no `timeoutMs`, so its caller (the outbox, an automation) holds the default request bound; the
 * group must answer inside it or the caller records a failure for a send that went out (planning#1177).
 */
export const GROUP_MEMBER_BOUND_MS: number = DEFAULT_UDS_REQUEST_TIMEOUT_MS - GROUP_ANSWER_MARGIN_MS

/** A target kind and what it delivers. */
export interface MemberKindCaps {
  readonly kind: string
  readonly caps: TargetKindCaps
}

/** What happened to one member of one send: the type of an entry of `SendResult.members`. */
export type MemberOutcome = GroupMemberOutcome

/** What a send to a group did, member by member. */
export interface GroupDeliveryReport {
  readonly groupId: string
  readonly outcomes: readonly MemberOutcome[]
  /** The reference each app member's push carried (only a member that took the send or is still running). */
  readonly refs: readonly MemberRef[]
}

/** The `dlv_` reference ONE app member's push named its notification by. */
export interface MemberRef {
  readonly targetId: string
  readonly ref: string
  /** Whose app it is: the one person the reference opens for. */
  readonly ownerUserId: string
}

/** What a caller asks of one delivery beyond the notification itself. */
export interface GroupDeliverOptions {
  /**
   * An external post: each app member is handed a reference of its own and an `open` that names it,
   * so the push opens that person's row in the Notifications app. A rule delivery mints its own.
   */
  readonly openInApp?: boolean
  /**
   * Called with every reference BEFORE any push goes out, so the caller can keep them first. If it
   * throws, the push goes out without `open` (a reference nothing can resolve is never sent) and
   * that is logged.
   */
  readonly beforePush?: (refs: readonly MemberRef[]) => Promise<void>
  /**
   * Keep what the app draws for these references, after `beforePush`. Only when it answers `true`
   * does each app member's push name its `content/<ref>`; it never holds the push back.
   */
  readonly keepContent?: (refs: readonly MemberRef[]) => Promise<boolean>
}

/** The references one delivery handed out, and whether each opens a content. */
interface MintedRefs {
  readonly byTarget: ReadonlyMap<string, MemberRef>
  readonly withContent: boolean
}

export interface GroupNotificationOutputDeps {
  /** Whether a user is an administrator; `null` when that could not be read. Absent: the marker alone decides. */
  readonly ownerIsAdministrator?: (userId: string) => Promise<boolean | null>
  readonly store: Pick<NotificationTargetStore, 'list' | 'getById'>
  /** Every notification target, groups included; `unreadable` names a holder that could not answer. */
  readonly listTargets: () => Promise<{
    readonly targets: readonly NotificationTargetRef[]
    readonly unreadable: readonly {
      readonly addonId: string
      readonly error: string
    }[]
  }>
  /** The kind catalogue without the group's own kind: what each member's kind delivers. */
  readonly listMemberKinds: () => Promise<readonly MemberKindCaps[]>
  readonly sendToMember: (input: {
    readonly addonId: string
    readonly targetId: string
    readonly notification: Notification
  }) => Promise<SendResult>
  /** The alarm panel's state; `null` = it could not be read. */
  readonly readAlarmState: (deviceId: number) => Promise<AlarmState | null>
  /** `site-modes.getModes`, read only for a schedule member whose schedule names a season or holiday. */
  readonly readSiteModes?: () => Promise<SiteModesReading>
  readonly ledger: MemberLedger
  /** Per-member bound; defaults to {@link GROUP_MEMBER_BOUND_MS}. */
  readonly memberBoundMs?: number
  readonly now: () => number
  readonly logger: IScopedLogger
}

const CANNED: Notification = {
  title: 'Dominevo',
  body: 'This is a Dominevo test notification.',
  format: 'text',
  priority: 3,
}

/**
 * What ONE member is handed (planning#1259): the notification with the member's own attachments
 * (media named by delivery id and a live-view reference for that member's owner) REPLACING the
 * group's when the member has an entry, the map itself never forwarded, and the group's face on it
 * only when the member's kind shows a sender face (`caps.senderFace`) and the group has a look (a
 * glyph or an image). The group's id always rides in `metadata.groupId`, look or not: it is the
 * scope a recipient mutes. The review path, the content path and `opensOn` ride only to an APP
 * member with an entry of its own: that entry exists exactly when the hub registered the delivery
 * for that member's owner. A member of another kind can have an entry too (its debug still), and
 * opens no path. `opensOn: 'clip'` also needs a clip or a GIF in that member's own list.
 */
function notificationForMember(
  group: Target,
  member: GroupMember,
  notification: Notification,
  face: NotificationFace | undefined,
  kind: string,
  ownCaps: TargetKindCaps | undefined,
): Notification {
  const {
    memberAttachments,
    face: _upstreamFace,
    metadata,
    review,
    reviewCount,
    content,
    undrawnBody,
    opensOn,
    ...rest
  } = notification
  const {
    [NOTIFICATION_META_RETRY_MEMBERS]: _retry,
    [NOTIFICATION_META_BARRED_MEMBERS]: _barred,
    [NOTIFICATION_META_STOPPED_MEMBERS]: _stopped,
    ...kept
  } = metadata ?? {}
  const own = memberAttachments?.[member.targetId]
  const opensPaths = own !== undefined && isAppKind(kind, ownCaps)
  const drawsContent = opensPaths && content !== undefined
  return {
    ...rest,
    ...(undrawnBody !== undefined && !drawsContent ? { body: undrawnBody } : {}),
    metadata: { ...kept, [NOTIFICATION_META_GROUP_ID]: group.id },
    ...(own !== undefined ? { attachments: [...own] } : {}),
    // A member the hub registered no delivery for would open a path that answers 404.
    ...(opensPaths && review !== undefined ? { review } : {}),
    ...(opensPaths && reviewCount !== undefined ? { reviewCount } : {}),
    ...(opensOn !== undefined && opensOnMissOf(opensOn, own, kind, ownCaps) === undefined
      ? { opensOn }
      : {}),
    ...(drawsContent ? { content } : {}),
    ...(face === undefined ? {} : { face }),
  }
}

/** Why a member goes without what the notification opens on. */
type OpensOnMiss = 'kind-has-no-opened-view' | 'no-registered-delivery' | 'no-clip'

/** `undefined` = this member is handed the choice. `own` is its entry of `memberAttachments`. */
function opensOnMissOf(
  opensOn: NonNullable<Notification['opensOn']>,
  own: NonNullable<Notification['memberAttachments']>[string] | undefined,
  kind: string,
  ownCaps: TargetKindCaps | undefined,
): OpensOnMiss | undefined {
  if (!isAppKind(kind, ownCaps)) return 'kind-has-no-opened-view'
  if (own === undefined) return 'no-registered-delivery'
  const hasClip = own.some(({ mediaType }) => mediaType === 'video' || mediaType === 'gif')
  return opensOn === 'clip' && !hasClip ? 'no-clip' : undefined
}

/**
 * Whether a kind is an app, by the same test the hub registers a delivery with: it takes a live
 * view. A kind whose caps could not be read is one only by its own id.
 */
function isAppKind(kind: string, ownCaps: TargetKindCaps | undefined): boolean {
  return ownCaps === undefined
    ? kind === DOMINEVO_APP_TARGET_KIND
    : ownCaps.attachments.mediaTypes.includes('live-grant')
}

/** Why a member goes without the group's face, when the group has one to give. */
type FaceMiss = 'kind-has-no-sender-face'

/**
 * The face one member wears: the group's look when the member's kind shows a sender face. A kind
 * whose caps could not be read is an app (`dominevo-app`) only by its own id: the app always shows
 * the face, and a catalogue that failed to answer must not strip it (planning#1442); any other kind
 * is left plain, never guessed.
 */
function faceForMember(
  group: Target,
  kind: string,
  ownCaps: TargetKindCaps | undefined,
): { readonly face: NotificationFace | undefined; readonly miss?: FaceMiss } {
  const face = groupFaceOf(group)
  if (face === undefined) return { face }
  const shows =
    ownCaps === undefined ? kind === DOMINEVO_APP_TARGET_KIND : ownCaps.senderFace === true
  return shows ? { face } : { face: undefined, miss: 'kind-has-no-sender-face' }
}

/**
 * Which failed members may be sent again (planning#1406): those whose push never left, EXCEPT a
 * fallback (at most one try overall) and a member whose fallback was sent or is pending in the same
 * pass (the person was reached another way). The mark is the outbox's only cue; the rest of the
 * outcome is untouched.
 */
function withRetryMarks(
  members: readonly GroupMember[],
  outcomes: readonly MemberOutcome[],
): MemberOutcome[] {
  const reachedIds = new Set(
    outcomes.filter((o) => o.status === 'sent' || o.status === 'pending').map((o) => o.targetId),
  )
  return outcomes.map((outcome) => {
    if (outcome.status !== 'failed' || outcome.neverLeft !== true) return outcome
    const own = members.find((member) => member.targetId === outcome.targetId)
    const coveredByFallback = members.some(
      (member) =>
        reachedIds.has(member.targetId) &&
        member.onlyIfUndelivered?.includes(outcome.targetId) === true,
    )
    if (own?.onlyIfUndelivered !== undefined || coveredByFallback) {
      const { neverLeft: _unmarked, ...plain } = outcome
      return plain
    }
    return outcome
  })
}

function summary(outcomes: readonly MemberOutcome[]): string {
  const failed = outcomes.flatMap((o) =>
    o.status === 'failed' ? [`${o.targetId}: ${o.error}`] : [],
  )
  return `group delivery failed for ${failed.length} of ${outcomes.length} members (${failed.join('; ')})`
}

export function createGroupNotificationOutputProvider(deps: GroupNotificationOutputDeps): {
  readonly provider: INotificationOutputProvider
  readonly deliver: (
    group: Target,
    notification: Notification,
    isTest?: boolean,
    deadlineAt?: number,
    options?: GroupDeliverOptions,
  ) => Promise<GroupDeliveryReport>
} {
  const { logger } = deps
  /** One deadline for a whole pass, members and fallbacks together, from the start of the send. */
  const passDeadline = (): number => Date.now() + (deps.memberBoundMs ?? GROUP_MEMBER_BOUND_MS)
  /**
   * The season and holiday for a `schedule` member that names one. A reading that cannot be had
   * leaves the member inactive (the schedule names a mode nobody answered) and says so (D49).
   */
  async function modesSiteOf(
    member: GroupMember,
    tags: { readonly groupId: string; readonly deviceId?: number },
  ): Promise<TimeSite | undefined> {
    const when = member.when
    if (when?.kind !== 'schedule' || when.schedule.modes === undefined) return undefined
    const zone = when.schedule.timezone ?? hostTimeZone()
    try {
      if (deps.readSiteModes === undefined) throw new Error('no reader for the site modes')
      return siteOfModes(await deps.readSiteModes(), zone)
    } catch (err: unknown) {
      logger.warn(
        'group member schedule names a season or holiday and the site modes are unreadable',
        {
          tags,
          meta: { groupId: member.targetId, error: errMsg(err) },
        },
      )
      return undefined
    }
  }

  /**
   * Whether a group holds only its owner's own targets: the marker says so, and so does an owner
   * who is no longer an administrator (an administrator's group outlives a demotion). A directory
   * read that failed leaves the marker's answer (D49). Asked once per group object, i.e. per pass.
   */
  const personalMemo = new WeakMap<Target, Promise<boolean>>()
  function isPersonal(group: Target, scope: GroupScope): Promise<boolean> {
    if (scope.personal) return Promise.resolve(true)
    if (scope.ownerUserId === null || deps.ownerIsAdministrator === undefined) {
      return Promise.resolve(false)
    }
    const owner = scope.ownerUserId
    const known = personalMemo.get(group)
    if (known !== undefined) return known
    const asked = deps.ownerIsAdministrator(owner).then(
      (admin) => admin === false,
      () => false,
    )
    personalMemo.set(group, asked)
    return asked
  }

  /**
   * An external post opens in the Notifications app: this app member is given a reference of its own
   * (kept for the report) and the `open` that names it. An authored link wins, and a member that is
   * not an app, or has no owner whose inbox the row would land in, is left alone.
   */
  function openInAppFor(
    notification: Notification,
    target: NotificationTargetRef,
    minted: MintedRefs,
  ): NotificationOpen | undefined {
    const deliveryRef = minted.byTarget.get(target.id)?.ref
    if (deliveryRef === undefined || notification.clickUrl !== undefined) return undefined
    return decideOpenTarget({ subject: { kind: 'delivery', deliveryRef } })
  }

  async function deliverMember(
    group: Target,
    member: GroupMember,
    notification: Notification,
    notificationKey: string,
    targets: ReadonlyMap<string, NotificationTargetRef>,
    unreadableHolders: readonly string[],
    byKind: ReadonlyMap<string, TargetKindCaps>,
    isTest: boolean,
    earlier: readonly MemberOutcome[],
    minted: MintedRefs,
    handedOff: Set<string>,
  ): Promise<MemberOutcome> {
    const tags = {
      groupId: group.id,
      ...(notification.deviceId !== undefined ? { deviceId: notification.deviceId } : {}),
    }
    const skip = (reason: GroupSkipReason): MemberOutcome => {
      logger.info('group member skipped', {
        tags,
        meta: { groupId: group.id, targetId: member.targetId, reason },
      })
      return { targetId: member.targetId, status: 'skipped', reason }
    }
    const target = targets.get(member.targetId)
    if (target === undefined) {
      // Only a COMPLETE read may call a target unknown: a holder that could not answer may hold it
      // (D49), so the member FAILS and the outbox retries it.
      if (unreadableHolders.length > 0) {
        const error = `target not found, and these holders could not be read: ${unreadableHolders.join(', ')}`
        logger.warn('group member failed: target not found on a partial read', {
          tags,
          meta: { groupId: group.id, targetId: member.targetId, unreadableHolders },
        })
        return { targetId: member.targetId, status: 'failed', error }
      }
      logger.warn('group member skipped: target not found', {
        tags,
        meta: { groupId: group.id, targetId: member.targetId, reason: 'unknown-target' },
      })
      return { targetId: member.targetId, status: 'skipped', reason: 'unknown-target' }
    }
    if (target.kind === NOTIFIER_GROUP_KIND) return skip('nested-group')
    // A personal group holds only its owner's own targets, and that is re-read here on EVERY delivery:
    // the write refused a foreign member once, but a target can change hands afterwards.
    const scope = groupScopeOf(group.config)
    if ((await isPersonal(group, scope)) && target.ownerUserId !== scope.ownerUserId) {
      logger.warn('group member skipped: member-not-owned', {
        tags,
        meta: {
          groupId: group.id,
          targetId: member.targetId,
          reason: 'member-not-owned',
          groupOwner: scope.ownerUserId,
        },
      })
      return { targetId: member.targetId, status: 'skipped', reason: 'member-not-owned' }
    }
    if (!target.enabled) return skip('target-disabled')
    // A test press is not an outbox retry: it never consults nor writes the delivered-set.
    if (!isTest && deps.ledger.wasDelivered(group.id, notificationKey, member.targetId)) {
      return skip('already-delivered')
    }
    if (!isTest && barredMembersOf(notification.metadata).has(member.targetId)) {
      return skip('subject-not-allowed')
    }
    // A retry names the members to send again; the others were handled by the pass before it.
    const named = isTest ? undefined : retryMembersOf(notification.metadata)
    const stopped = !isTest && stoppedMembersOf(notification.metadata).has(member.targetId)
    if (named !== undefined && !named.has(member.targetId) && !stopped) {
      return skip('already-delivered')
    }
    const alarm =
      member.when?.kind === 'alarm' ? await deps.readAlarmState(member.when.deviceId) : undefined
    const site = await modesSiteOf(member, tags)
    const decision = decideMember({
      member,
      notification,
      nowMs: deps.now(),
      ...(site !== undefined ? { site } : {}),
      ...(alarm !== undefined ? { alarmState: alarm } : {}),
    })
    if (!decision.send) return skip(decision.reason)
    if (!escalationNeeded(member, earlier)) return skip('escalation-not-needed')
    if (deps.ledger.isThrottled(group.id, member.targetId, member.throttleSec)) {
      return skip('throttled')
    }
    // Last: a member its own policy leaves out keeps that reason, and its fallback.
    if (stopped) return skip('stopped')
    const ownCaps = byKind.get(target.kind)
    const { face, miss } = faceForMember(group, target.kind, ownCaps)
    if (miss !== undefined) {
      logger.info('group member goes without the group face', {
        tags,
        meta: { groupId: group.id, targetId: member.targetId, kind: target.kind, reason: miss },
      })
    }
    const { opensOn } = notification
    const opensOnMiss =
      opensOn === undefined
        ? undefined
        : opensOnMissOf(
            opensOn,
            notification.memberAttachments?.[member.targetId],
            target.kind,
            ownCaps,
          )
    if (opensOnMiss !== undefined) {
      logger.info('group member goes without what it opens on', {
        tags,
        meta: {
          groupId: group.id,
          targetId: member.targetId,
          kind: target.kind,
          opensOnDropped: opensOn,
          reason: opensOnMiss,
        },
      })
    }
    const own = notificationForMember(group, member, notification, face, target.kind, ownCaps)
    const opens = openInAppFor(own, target, minted)
    const drawn = minted.withContent ? minted.byTarget.get(target.id)?.ref : undefined
    const shaped = shapeForMember(member, {
      ...own,
      ...(opens === undefined ? {} : { open: opens }),
      ...(drawn === undefined ? {} : { deliveryRef: drawn, content: `content/${drawn}` }),
    })
    try {
      // From here the push may have left, whatever comes back.
      handedOff.add(member.targetId)
      const result = await deps.sendToMember({
        addonId: target.addonId,
        targetId: member.targetId,
        notification: ownCaps === undefined ? shaped : clampToCaps(shaped, ownCaps),
      })
      if (!result.success) {
        const error = result.error ?? 'send failed'
        logger.warn('group member delivery failed', {
          tags,
          meta: { groupId: group.id, targetId: member.targetId, error },
        })
        return {
          targetId: member.targetId,
          status: 'failed',
          error,
          ...(result.neverLeft === true ? { neverLeft: true as const } : {}),
        }
      }
      // Accepted and deliberately not sent (a muted phone): nothing was delivered, so a fallback still fires.
      if (result.skipped !== undefined) {
        handedOff.delete(member.targetId)
        return skip(result.skipped)
      }
      if (!isTest) deps.ledger.markDelivered(group.id, notificationKey, member.targetId)
      deps.ledger.markSent(group.id, member.targetId)
      logger.info('group member delivered', {
        tags,
        meta: { groupId: group.id, targetId: member.targetId },
      })
      return { targetId: member.targetId, status: 'sent' }
    } catch (err) {
      const error = errMsg(err)
      logger.warn('group member delivery threw', {
        tags,
        meta: { groupId: group.id, targetId: member.targetId, error },
      })
      return { targetId: member.targetId, status: 'failed', error }
    }
  }

  /**
   * Waits for a member at most `memberBoundMs`. A member still running then is `pending`, not failed:
   * the send may well complete (a slow speaker), and its late outcome is logged when it arrives.
   */
  async function boundMember(
    group: Target,
    member: GroupMember,
    notification: Notification,
    running: Promise<MemberOutcome>,
    deadlineAt: number,
  ): Promise<MemberOutcome> {
    const boundMs = Math.max(
      0,
      Math.min(deps.memberBoundMs ?? GROUP_MEMBER_BOUND_MS, deadlineAt - Date.now()),
    )
    const tags = {
      groupId: group.id,
      ...(notification.deviceId !== undefined ? { deviceId: notification.deviceId } : {}),
    }
    const settled = running.catch(
      (err: unknown): MemberOutcome => ({
        targetId: member.targetId,
        status: 'failed',
        error: errMsg(err),
      }),
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    const bound = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), boundMs)
    })
    const first = await Promise.race([settled, bound])
    clearTimeout(timer)
    if (first !== null) return first
    logger.warn('group member still running at its bound', {
      tags,
      meta: {
        groupId: group.id,
        targetId: member.targetId,
        boundMs: boundMs,
      },
    })
    void settled.then((late) => {
      const line = {
        tags,
        meta: { groupId: group.id, targetId: member.targetId, status: late.status },
      }
      if (late.status === 'failed') logger.warn('group member late outcome', line)
      else logger.info('group member late outcome', line)
    })
    return { targetId: member.targetId, status: 'pending' }
  }

  async function deliverPass(
    group: Target,
    notification: Notification,
    isTest: boolean,
    deadlineAt: number,
    options?: GroupDeliverOptions,
  ): Promise<GroupDeliveryReport> {
    const { members, invalid } = groupMembersOf(group.config)
    if (invalid > 0) {
      logger.warn('group has member rows that could not be read; they are not delivered to', {
        tags: { groupId: group.id },
        meta: { groupId: group.id, invalid },
      })
    }
    const read = await deps.listTargets()
    const targets = new Map(read.targets.map((target) => [target.id, target]))
    const unreadableHolders = read.unreadable.map((holder) => holder.addonId)
    // An external post: every app member with an owner gets its reference now, kept by the caller
    // before the first push (a reference is never sent that nothing could resolve).
    const minted = new Map<string, MemberRef>()
    let withContent = false
    if (
      options?.openInApp === true &&
      (notification.clickUrl === undefined || options.keepContent !== undefined)
    ) {
      for (const member of members) {
        const target = targets.get(member.targetId)
        if (target?.kind === DOMINEVO_APP_TARGET_KIND && target.ownerUserId !== undefined) {
          minted.set(member.targetId, {
            targetId: member.targetId,
            ref: mintDeliveryRef(),
            ownerUserId: target.ownerUserId,
          })
        }
      }
      if (minted.size > 0 && options.beforePush !== undefined) {
        try {
          await options.beforePush([...minted.values()])
        } catch (err: unknown) {
          logger.warn('group post references could not be kept: the push goes out without open', {
            tags: {
              groupId: group.id,
              ...(notification.deviceId !== undefined ? { deviceId: notification.deviceId } : {}),
            },
            meta: { groupId: group.id, error: errMsg(err) },
          })
          minted.clear()
        }
      }
      if (minted.size > 0 && options.keepContent !== undefined) {
        withContent = await options.keepContent([...minted.values()]).catch((err: unknown) => {
          logger.warn('group post content could not be kept: the push goes with its text', {
            tags: { groupId: group.id },
            meta: { groupId: group.id, error: errMsg(err) },
          })
          return false
        })
      }
    }
    const handedOff = new Set<string>()
    const key = MemberLedger.notificationKey(notification)
    const byKind = await deps
      .listMemberKinds()
      .then((kinds) => new Map(kinds.map((kind) => [kind.kind, kind.caps])))
      .catch((err: unknown): ReadonlyMap<string, TargetKindCaps> => {
        logger.warn('member kind caps could not be read; members degrade on their own', {
          tags: { groupId: group.id },
          meta: { error: errMsg(err) },
        })
        return new Map()
      })
    const run = (member: GroupMember, earlier: readonly MemberOutcome[]): Promise<MemberOutcome> =>
      boundMember(
        group,
        member,
        notification,
        deliverMember(
          group,
          member,
          notification,
          key,
          targets,
          unreadableHolders,
          byKind,
          isTest,
          earlier,
          { byTarget: minted, withContent },
          handedOff,
        ),
        deadlineAt,
      )
    // Members that do not depend on an earlier outcome all go out together, so one slow notifier
    // never delays the rest (planning#1157). A notifier provider owns any serialisation of its own
    // calls; the group does not queue per kind. A fallback (`onlyIfUndelivered`) waits for them.
    const independent = members.filter((member) => member.onlyIfUndelivered === undefined)
    const byMember = new Map<GroupMember, MemberOutcome>()
    const settled = await Promise.allSettled(independent.map((member) => run(member, [])))
    independent.forEach((member, index) => {
      const result = settled[index]
      byMember.set(
        member,
        result?.status === 'fulfilled'
          ? result.value
          : { targetId: member.targetId, status: 'failed', error: errMsg(result?.reason) },
      )
    })
    const earlier: MemberOutcome[] = [...byMember.values()]
    for (const member of members) {
      if (byMember.has(member)) continue
      // The whole pass answers inside one deadline: a fallback with no time left is not started.
      if (deadlineAt - Date.now() <= 0 && escalationNeeded(member, earlier)) {
        logger.warn('group fallback member not started: the group send is out of time', {
          tags: {
            groupId: group.id,
            ...(notification.deviceId !== undefined ? { deviceId: notification.deviceId } : {}),
          },
          meta: { groupId: group.id, targetId: member.targetId },
        })
        const unstarted: MemberOutcome = { targetId: member.targetId, status: 'pending' }
        byMember.set(member, unstarted)
        earlier.push(unstarted)
        continue
      }
      const outcome = await run(member, earlier)
      byMember.set(member, outcome)
      earlier.push(outcome)
    }
    const outcomes = members.flatMap((member) => {
      const outcome = byMember.get(member)
      return outcome === undefined ? [] : [outcome]
    })
    // A reference stays for a member whose push may have left (sent, pending, or failed after the hand-off); one refused before it has none.
    const refs = outcomes.flatMap((outcome) => {
      const minting = minted.get(outcome.targetId)
      return minting !== undefined && handedOff.has(outcome.targetId) ? [minting] : []
    })
    return { groupId: group.id, outcomes: withRetryMarks(members, outcomes), refs }
  }

  /** The passes running now, by group and notification key: a retry joins one instead of starting another. */
  const inFlight = new Map<string, Promise<GroupDeliveryReport>>()

  function deliver(
    group: Target,
    notification: Notification,
    isTest = false,
    deadlineAt: number = passDeadline(),
    options?: GroupDeliverOptions,
  ): Promise<GroupDeliveryReport> {
    if (isTest) return deliverPass(group, notification, true, deadlineAt, options)
    const flightKey = [group.id, MemberLedger.notificationKey(notification)].join('\u0000')
    const running = inFlight.get(flightKey)
    if (running !== undefined) {
      logger.info('joined in-flight group delivery', {
        tags: {
          groupId: group.id,
          ...(notification.deviceId !== undefined ? { deviceId: notification.deviceId } : {}),
        },
        meta: { groupId: group.id },
      })
      return running
    }
    const pass = deliverPass(group, notification, false, deadlineAt, options).finally(() => {
      if (inFlight.get(flightKey) === pass) inFlight.delete(flightKey)
    })
    inFlight.set(flightKey, pass)
    return pass
  }

  async function sendTo(
    group: Target | null,
    id: string,
    notification: Notification,
    isTest: boolean,
    deadlineAt: number,
  ): Promise<SendResult> {
    if (group === null) return { success: false, error: `Unknown target '${id}'` }
    const report = await deliver(group, notification, isTest, deadlineAt)
    const members = [...report.outcomes]
    // Dead only when every member that was tried definitively failed: one that got it, or that is
    // still running at its bound, makes the row sent (a retry of a group is never safe, planning#1177).
    const failed = members.some((outcome) => outcome.status === 'failed')
    const reached = members.some((o) => o.status === 'sent' || o.status === 'pending')
    return failed && !reached
      ? { success: false, error: summary(report.outcomes), members }
      : { success: true, members }
  }

  const provider: INotificationOutputProvider = {
    listTargetKinds: async (): Promise<TargetKind[]> => [groupTargetKind()],
    discoverTargets: async () => [],
    probeTargetConfig: async ({ kind }) => ({
      ok: false,
      resolvedUrl: '',
      error: `Kind '${kind}' does not support credential probing`,
    }),
    send: async ({ targetId, notification }) => {
      const deadlineAt = passDeadline()
      const group = await deps.store.getById(targetId)
      if (group !== null && !group.enabled) return { success: false, error: 'Target is disabled' }
      return sendTo(group, targetId, notification, false, deadlineAt)
    },
    testTarget: async ({ targetId, sample }) => {
      const deadlineAt = passDeadline()
      return sendTo(
        await deps.store.getById(targetId),
        targetId,
        sample ?? CANNED,
        true,
        deadlineAt,
      )
    },
  }
  return { provider, deliver }
}
