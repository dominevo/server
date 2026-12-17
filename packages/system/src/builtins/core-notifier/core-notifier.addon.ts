/**
 * Core notifier — owns the `group` notification target (D1071).
 *
 * A group is a target like any other: an instance of `notification-output` of the record kind
 * `notify-group`, listed with the other targets, usable by a notification rule and by the automation
 * "Send notification" step. Delivering to it is one `notificationOutput.send` per member, under the
 * member's own policy. It keeps no credentials: members keep theirs.
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type AddonInitResult,
  AlarmPanelStatusSchema,
  BaseAddon,
  errMsg,
  breakGlassAdminFrom,
  buildNotificationTargetInstances,
  integrationInstancesCapability,
  listNotificationTargets,
  NOTIFIER_GROUP_ADDON_ID,
  NotificationTargetStore,
  notificationGroupsCapability,
  notificationOutputCapability,
  type PeerBytesTicket,
} from '@dominevo/types'
import { groupRecordKinds, groupTargetKind } from './group-descriptor.js'
import { createGroupImageService } from './group-image.js'
import { groupInstancesSpec, refuseNestedGroups, releaseImageOnDelete } from './group-instances.js'
import { GROUP_LOOK_PRESETS } from './group-presets.js'
import { createGroupNotificationOutputProvider } from './group-notification-output.js'
import { createNotificationGroupsProvider } from './group-posts-provider.js'
import { groupPostRecordKinds } from './group-post-records.js'
import { GroupPostStore } from './group-post-store.js'
import {
  GROUP_SEND_BURST,
  GROUP_SEND_REFILL_MS,
  GroupSendLimiter,
  SENDER_SEND_BURST,
  SENDER_SEND_REFILL_MS,
} from './group-send-limiter.js'
import { MemberLedger } from './member-ledger.js'
import { readMemberKinds } from './member-kinds.js'

const SHIPPED_ASSET_PATTERN: RegExp = /^[a-z0-9-]+\.(png|jpg)$/

export class CoreNotifierAddon extends BaseAddon {
  readonly id: string = NOTIFIER_GROUP_ADDON_ID

  constructor() {
    super({})
  }

  /** A preset's shipped image, offered over `ctx.peerBytes` (D613); null when it is not shipped. */
  private async offerShippedAsset(asset: string): Promise<PeerBytesTicket | null> {
    const peer = this.ctx.peerBytes
    if (peer === undefined || !SHIPPED_ASSET_PATTERN.test(asset)) return null
    const dir = join(dirname(fileURLToPath(import.meta.url)), 'assets', 'group-presets')
    let bytes: Buffer
    try {
      bytes = await readFile(join(dir, asset))
    } catch {
      return null
    }
    const offer = await peer.offerBuffer({
      bytes,
      contentType: asset.endsWith('.png') ? 'image/png' : 'image/jpeg',
      label: `group preset ${asset}`,
    })
    return offer.kind === 'ticket' ? offer.ticket : null
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    const records = this.ctx.records
    const api = this.ctx.api
    if (records === undefined) throw new Error('core-notifier needs ctx.records on the hub')
    if (api === undefined) throw new Error('core-notifier needs ctx.api to reach its members')
    await records.declare(groupRecordKinds)
    await records.declare(groupPostRecordKinds)
    const logger = this.ctx.logger.child('notification-output')
    const store = NotificationTargetStore.of(
      records,
      NOTIFIER_GROUP_ADDON_ID,
      groupRecordKinds,
      [groupTargetKind()],
      { logger },
    )
    const group = createGroupNotificationOutputProvider({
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
    const images = createGroupImageService({
      groups: store,
      artifacts: {
        openUpload: (input) => api.artifacts.openUpload.mutate(input),
        importUrl: (input) => api.artifacts.importUrl.mutate(input),
        importTicket: (input) => api.artifacts.importTicket.mutate(input),
        derive: (input) => api.artifacts.derive.mutate(input),
        describe: (input) => api.artifacts.describe.query(input),
        setOwned: (input) => api.artifacts.setOwned.mutate(input),
        listOwned: (input) => api.artifacts.listOwned.query(input),
      },
      presets: GROUP_LOOK_PRESETS,
      offerShippedAsset: (asset) => this.offerShippedAsset(asset),
      logger,
    })
    const groups = createNotificationGroupsProvider({
      groups: store,
      images,
      deliver: group.deliver,
      posts: GroupPostStore.of(records, logger),
      limiter: new GroupSendLimiter({ burst: GROUP_SEND_BURST, refillMs: GROUP_SEND_REFILL_MS }),
      senderLimiter: new GroupSendLimiter({
        burst: SENDER_SEND_BURST,
        refillMs: SENDER_SEND_REFILL_MS,
      }),
      now: () => Date.now(),
      newId: () => randomUUID(),
      logger,
    })
    const instances = releaseImageOnDelete(
      refuseNestedGroups(
        buildNotificationTargetInstances(
          records,
          groupInstancesSpec({ mintId: () => randomUUID() }),
          {
            logger,
            breakGlassAdmin: breakGlassAdminFrom(api),
            // Groups stay admin-only: a member is not checked against who owns it.
            userScoped: false,
          },
        ),
        async () => new Set((await store.list()).map((target) => target.id)),
      ),
      (groupId) => images.release(groupId),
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
      ],
    }
  }
}

export default CoreNotifierAddon
