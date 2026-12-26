/**
 * Core notifier — owns the `group` notification target (D1071).
 *
 * A group is a target like any other: an instance of `notification-output` of the record kind
 * `notify-group`, listed with the other targets, usable by a notification rule and by the automation
 * "Send notification" step. Delivering to it is one `notificationOutput.send` per member, under the
 * member's own policy. It keeps no credentials: members keep theirs.
 */
import { randomUUID } from 'node:crypto'
import {
  deviceRemovalHookCapability,
  type AddonInitResult,
  AlarmPanelStatusSchema,
  BaseAddon,
  breakGlassAdminFrom,
  errMsg,
  integrationInstancesCapability,
  listNotificationTargets,
  listNotificationTargetsFrom,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIERS_ADDON_ID,
  NotificationTargetStore,
  notificationGroupsCapability,
  notificationOutputCapability,
  notificationTargetKindOf,
  uiLocaleFor,
} from '@dominevo/types'
import { createGroupDeviceHook } from './group-device-hook.js'
import { ownerStandingFrom } from './group-owner-standing.js'
import { groupRecordKinds, groupTargetKind } from './group-descriptor.js'
import { createGroupImageService } from './group-image.js'
import { createGroupQueue } from './group-queue.js'
import { createGroupMagicCodeService, groupMagicCodeRecordKinds } from './group-magic-code.js'
import { createGroupDoor, releaseImageOnDelete } from './group-instances.js'
import { withGroupLook } from './group-look-instances.js'
import { createGroupNotificationOutputProvider } from './group-notification-output.js'
import { groupPostRecordKinds } from './group-post-records.js'
import { GroupPostStore } from './group-post-store.js'
import { serverText } from '../shared/server-text.js'
import { createNotificationGroupsProvider } from './group-posts-provider.js'
import {
  GROUP_SEND_BURST,
  GROUP_SEND_REFILL_MS,
  GroupSendLimiter,
  SENDER_SEND_BURST,
  SENDER_SEND_REFILL_MS,
} from './group-send-limiter.js'
import { readMemberKinds } from './member-kinds.js'
import { memberKindsSource } from './member-kinds-source.js'
import { MemberLedger } from './member-ledger.js'
import { createOwnGroups } from './own-groups.js'
import { createOwnNotifiers, ownNotifierLimits } from './own-notifiers.js'
import { ownCallLimits, registeredInstancesDoor } from './own-person.js'

export class CoreNotifierAddon extends BaseAddon {
  readonly id: string = NOTIFIER_GROUP_ADDON_ID

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    const records = this.ctx.records
    const api = this.ctx.api
    if (records === undefined) throw new Error('core-notifier needs ctx.records on the hub')
    if (api === undefined) throw new Error('core-notifier needs ctx.api to reach its members')
    await records.declare(groupRecordKinds)
    await records.declare(groupPostRecordKinds)
    await records.declare(groupMagicCodeRecordKinds)
    const logger = this.ctx.logger.child('notification-output')
    const store = NotificationTargetStore.of(
      records,
      NOTIFIER_GROUP_ADDON_ID,
      groupRecordKinds,
      [groupTargetKind()],
      { logger },
    )
    const standing = ownerStandingFrom(() => api.userManagement.listUsers.query(), logger)
    const isAdministrator = standing.isAdministrator
    const group = createGroupNotificationOutputProvider({
      ownerIsAdministrator: isAdministrator,
      store,
      listTargets: () => listNotificationTargets(api),
      listMemberKinds: () => readMemberKinds(api),
      sendToMember: (input) =>
        api.notificationOutput.send.mutate({
          addonId: input.addonId,
          targetId: input.targetId,
          notification: input.notification,
        }),
      readAlarmState: async (deviceId) => {
        try {
          const status = AlarmPanelStatusSchema.safeParse(
            await api.alarmPanel.getStatus.query({ deviceId }),
          )
          if (status.success) return status.data.state
          logger.warn('alarm panel status is not readable; the member is skipped', {
            tags: { deviceId },
            meta: { deviceId, error: status.error.message },
          })
          return null
        } catch (err) {
          logger.warn('alarm panel read failed; the member is skipped', {
            tags: { deviceId },
            meta: { deviceId, error: errMsg(err) },
          })
          return null
        }
      },
      readSiteModes: async () => (await api.siteModes.getModes.query({})).modes,
      ledger: new MemberLedger({ now: () => Date.now() }),
      now: () => Date.now(),
      logger,
    })
    const writes = createGroupQueue()
    const images = createGroupImageService({
      groups: store,
      writes,
      // One person's URL fetches: a burst of 5, then one every 10 s.
      importLimiter: new GroupSendLimiter({ burst: 5, refillMs: 10_000 }),
      artifacts: {
        openUpload: (input) => api.artifacts.openUpload.mutate(input),
        importUrl: (input) => api.artifacts.importUrl.mutate(input),
        derive: (input) => api.artifacts.derive.mutate(input),
        describe: (input) => api.artifacts.describe.query(input),
        setOwned: (input) => api.artifacts.setOwned.mutate(input),
        listOwned: (input) => api.artifacts.listOwned.query(input),
      },
      logger,
    })
    const codes = createGroupMagicCodeService(records, {
      groups: store,
      now: () => Date.now(),
      logger,
    })
    const groups = createNotificationGroupsProvider({
      groups: store,
      images,
      codes,
      own: {
        ...createOwnGroups({
          groups: store,
          door: () =>
            registeredInstancesDoor(this.ctx.kernel.capabilityRegistry, NOTIFIER_GROUP_ADDON_ID),
          limits: ownCallLimits(),
          logger,
        }),
        ...createOwnNotifiers({
          door: () =>
            registeredInstancesDoor(this.ctx.kernel.capabilityRegistry, NOTIFIERS_ADDON_ID),
          limits: ownNotifierLimits(),
          logger,
        }),
      },
      artifacts: {
        importUrl: (input) => api.artifacts.importUrl.mutate(input),
        setOwned: (input) => api.artifacts.setOwned.mutate(input),
      },
      keepContent: (input) => api.notificationSend.keepContent.mutate(input),
      moreWords: async () => {
        const language = await api.system.info
          .query()
          .then((info) => info.defaultLanguage)
          .catch((err: unknown) => {
            logger.warn('the hub language could not be read; a post is closed in English', {
              meta: { error: errMsg(err) },
            })
            return null
          })
        const locale = language === null ? 'en' : uiLocaleFor(language)
        return {
          text: (left) => serverText(locale, 'notifications.blocks.more', { count: left }),
          closed: (left) =>
            left === null
              ? serverText(locale, 'notifications.blocks.closedMore.unknown')
              : serverText(
                  locale,
                  `notifications.blocks.closedMore.${left === 1 ? 'one' : 'other'}`,
                  { count: left },
                ),
        }
      },
      deliver: group.deliver,
      ownerActive: standing.isActive,
      posts: GroupPostStore.of(records),
      limiter: new GroupSendLimiter({ burst: GROUP_SEND_BURST, refillMs: GROUP_SEND_REFILL_MS }),
      senderLimiter: new GroupSendLimiter({
        burst: SENDER_SEND_BURST,
        refillMs: SENDER_SEND_REFILL_MS,
      }),
      now: () => Date.now(),
      newId: () => randomUUID(),
      logger,
    })
    const ownInstances = createGroupDoor({
      records,
      store,
      writes,
      logger,
      breakGlassAdmin: breakGlassAdminFrom(api),
      isAdministrator,
      mintId: () => randomUUID(),
      readTargets: (own) => listNotificationTargetsFrom(memberKindsSource(api, own)),
    })
    const instances = releaseImageOnDelete(
      withGroupLook(ownInstances, {
        readMemberKinds: async () => {
          const read = await listNotificationTargetsFrom(memberKindsSource(api, ownInstances))
          return {
            kinds: new Map(
              read.targets.map((target) => [target.id, notificationTargetKindOf(target.kind)]),
            ),
            complete: read.unreadable.length === 0,
          }
        },
        groupsWithCode: () => codes.issued(),
        logger,
      }),
      async (groupId) => {
        await images.release(groupId)
        await codes.release(groupId)
      },
    )
    void store
      .list()
      .then((targets) => images.reconcile(targets.map((target) => target.id)))
      .catch((err: unknown) =>
        logger.warn('group image reconcile did not run', { meta: { error: errMsg(err) } }),
      )
    this.ctx.logger.info('CoreNotifier initialized')
    return {
      providers: [
        { capability: notificationOutputCapability, provider: group.provider },
        { capability: integrationInstancesCapability, provider: instances },
        { capability: notificationGroupsCapability, provider: groups },
        {
          capability: deviceRemovalHookCapability,
          provider: createGroupDeviceHook({ groups: store, writes, logger }),
        },
      ],
    }
  }
}

export default CoreNotifierAddon
