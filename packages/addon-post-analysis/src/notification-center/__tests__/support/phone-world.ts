/**
 * What a phone receives, with no fake between the button and the sealed push: the real dispatcher,
 * the real button mint, the real group fan-out, the real app notifier and the real push builder.
 * Only the relay is replaced: the "phone" opens the envelope with its own key.
 */
import {
  type AlarmArmMode,
  type InstanceApi,
  instanceApiOverTargets,
  instanceSourceOverApi,
  listNotificationTargets,
  type NcRule,
  notificationTargetKindOf,
  type SendResult,
  type Target,
} from '@dominevo/types'
import { groupTargetKind } from '../../../../../system/src/builtins/core-notifier/group-descriptor.js'
import { createGroupNotificationOutputProvider } from '../../../../../system/src/builtins/core-notifier/group-notification-output.js'
import { MemberLedger } from '../../../../../system/src/builtins/core-notifier/member-ledger.js'
import {
  openEnvelope,
  phoneKey,
} from '../../../../../system/src/builtins/personal-devices/__tests__/push-test-support.js'
import { buildAppNotificationOutput } from '../../../../../system/src/builtins/personal-devices/notify/app-notification-output.js'
import {
  appTargetId,
  dominevoAppTargetKind,
} from '../../../../../system/src/builtins/personal-devices/notify/app-target-kind.js'
import { PushDeliveryStore } from '../../../../../system/src/builtins/personal-devices/push/delivery-store.js'
import { buildRelayPush } from '../../../../../system/src/builtins/personal-devices/push/push-payload.js'
import type { LogLine } from '../../../pipeline-analytics/__tests__/boot-analytics.js'
import { makeRecordingLogger } from '../../../pipeline-analytics/__tests__/boot-analytics.js'
import { readNcTargets } from '../../../pipeline-analytics/boot/nc-target-instances.js'
import { buildActionUrl, NcActionTokenRegistry } from '../../action-token.js'
import { NcDeliveryIndex } from '../../delivery-index.js'
import { NcDispatcher, type NcDispatcherDeps, type NcSendInput } from '../../dispatcher.js'
import { type MintButtonsHost, mintButtons, snoozeButtonLabel } from '../../mint-buttons.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { toWireNotification } from '../../wire-attachment.js'

export const PHONE_NOW = 1_800_000_000_000
export const HUB = 'https://hub.example.com'
const APP_ADDON = 'personal-devices'
const GROUP_ADDON = 'core-notifier'
const key = phoneKey()

/** One push as the phone sees it once opened. */
export interface OpenedPush {
  readonly targetId: string
  readonly plain: Record<string, unknown>
  readonly act: readonly Record<string, unknown>[]
  readonly step: string
  readonly collapseId: string | undefined
}

export function phone(deviceId: number, ownerUserId: string): Target {
  return {
    id: appTargetId(deviceId),
    name: `phone-${deviceId}`,
    kind: 'dominevo-app',
    addonId: APP_ADDON,
    enabled: true,
    config: { ownerUserId },
  }
}

export function chat(id: string, ownerUserId?: string): Target {
  return {
    id,
    name: id,
    kind: 'chat',
    addonId: 'notifiers',
    enabled: true,
    config: ownerUserId === undefined ? {} : { ownerUserId },
  }
}

export function group(
  id: string,
  ownerUserId: string,
  members: readonly Record<string, unknown>[],
): Target {
  return {
    id,
    name: id,
    kind: 'group',
    addonId: GROUP_ADDON,
    enabled: true,
    config: { ownerUserId, members },
  }
}

const CHAT_KIND = {
  kind: 'chat',
  caps: {
    attachments: { mediaTypes: ['image' as const], mode: 'url' as const, max: 1 },
    actions: 5,
    levels: [],
    format: ['text' as const],
    clickUrl: true,
    sound: false,
    ttl: false,
    bodyMaxLen: 4000,
  },
}

/** The same chat, showing a picture and a GIF. */
const MEDIA_CHAT_KIND = {
  ...CHAT_KIND,
  caps: {
    ...CHAT_KIND.caps,
    attachments: { mediaTypes: ['image' as const, 'gif' as const], mode: 'url' as const, max: 4 },
  },
}

export interface PhoneWorldOptions {
  readonly rule: NcRule | null
  readonly targets: readonly Target[]
  readonly panel?: { readonly deviceId: number; readonly modes: readonly AlarmArmMode[] }
  readonly snoozeGate?: NcDispatcherDeps['snoozeGate']
  /** What the hand-over to one member answers instead of sending; undefined = really sent. */
  readonly refuseMember?: (targetId: string) => SendResult | undefined
  /** Runs before each hand-over to a notifier; what it throws is what the call throws. */
  readonly beforeSend?: () => void
  /** The name of a device; every device is `Gate` when absent. */
  readonly deviceName?: NcDispatcherDeps['getDeviceName']
  readonly dispatcher?: Partial<NcDispatcherDeps>
  /** Hand the notifiers the attachments too, as they cross to them; the chat then takes GIFs. */
  readonly withMedia?: boolean
}

export interface PhoneWorld {
  readonly dispatcher: NcDispatcher
  readonly index: NcDeliveryIndex
  readonly tokens: NcActionTokenRegistry
  readonly parked: PushDeliveryStore
  /** What the dispatcher handed to the notifiers, before any fan-out. */
  readonly sends: NcSendInput[]
  readonly pushes: OpenedPush[]
  /** What the chat member was handed. */
  readonly chats: { readonly targetId: string; readonly actionIds: readonly string[] }[]
  /** The media each chat member was handed, with `withMedia`. */
  readonly chatMedia: (readonly string[])[]
  readonly logs: LogLine[]
  readonly mintHost: MintButtonsHost
  open(sealed: string): Record<string, unknown>
}

/**
 * A real holder describes a kind by its target kind (`dominevo-app`); the shared fixture answers with
 * the record kind (`notify-dominevo-app`), and a phone then has no caps and is not seen as an app.
 */
function asProvidersDescribe(api: InstanceApi): InstanceApi {
  const { describe, listInstances } = api.integrationInstances
  return {
    ...api,
    integrationInstances: {
      describe: {
        query: async (input) => {
          const said = await describe.query(input)
          const kinds = (said.kinds ?? []).map((k) => ({
            ...k,
            id: notificationTargetKindOf(k.id),
          }))
          return { ...said, kinds }
        },
      },
      listInstances: {
        query: async (input) =>
          (await listInstances.query(input)).map((i) => ({
            ...i,
            ...(i.kind === undefined ? {} : { kind: notificationTargetKindOf(i.kind) }),
          })),
      },
    },
  }
}

function actOf(plain: Record<string, unknown>): Record<string, unknown>[] {
  const act: unknown = plain['act']
  if (!Array.isArray(act)) return []
  const entries: readonly unknown[] = act
  return entries.flatMap((entry) =>
    typeof entry === 'object' && entry !== null ? [{ ...entry }] : [],
  )
}

function mediaOf({ notification }: NcSendInput) {
  const { attachments, memberAttachments } = toWireNotification(notification)
  return {
    ...(attachments === undefined ? {} : { attachments }),
    ...(memberAttachments === undefined ? {} : { memberAttachments }),
  }
}

export function makePhoneWorld(options: PhoneWorldOptions): PhoneWorld {
  const logs: LogLine[] = []
  const logger = makeRecordingLogger(logs)
  const now = (): number => PHONE_NOW
  const index = new NcDeliveryIndex(now)
  const tokens = new NcActionTokenRegistry(now)
  const parked = new PushDeliveryStore(now)
  const sends: NcSendInput[] = []
  const pushes: OpenedPush[] = []
  const chats: { targetId: string; actionIds: readonly string[] }[] = []
  const chatMedia: (readonly string[])[] = []
  const texts = new NcTextCatalog()
  const api = asProvidersDescribe(instanceApiOverTargets(() => options.targets))
  const appKind = dominevoAppTargetKind(APP_ADDON)
  const chatKind = options.withMedia === true ? MEDIA_CHAT_KIND : CHAT_KIND
  const ownerOf = (targetId: string): string => {
    const owner = options.targets.find((t) => t.id === targetId)?.config['ownerUserId']
    return typeof owner === 'string' ? owner : ''
  }

  const app = buildAppNotificationOutput({
    addonId: APP_ADDON,
    logger,
    send: async (deviceId, notification, face) => {
      const targetId = appTargetId(deviceId)
      const built = await buildRelayPush({
        notification,
        publicKeyJwk: key.jwk,
        keyFingerprint: 'fp',
        threadId: `device-${deviceId}`,
        nowMs: PHONE_NOW,
        ...(face === undefined ? {} : { face }),
        ...(notification.deliveryRef === undefined
          ? {}
          : { notificationId: notification.deliveryRef }),
        more: { store: parked, deviceId, ownerUserId: ownerOf(targetId) },
        ...((notification.actions ?? []).some((a) => a.typed !== undefined)
          ? { typed: { hub: HUB, k: `cap-of-${ownerOf(targetId)}` } }
          : {}),
      })
      const plain = openEnvelope(built.payload.e, key.privateKey)
      pushes.push({
        targetId,
        plain,
        act: actOf(plain),
        step: built.step.name,
        collapseId: built.collapseId,
      })
      return { status: 'sent', trimmed: built.trimmed }
    },
  })

  const groups = createGroupNotificationOutputProvider({
    store: {
      list: async () => options.targets.filter((t) => t.kind === 'group'),
      getById: async (id) => options.targets.find((t) => t.id === id) ?? null,
    },
    listTargets: () => listNotificationTargets(api),
    listMemberKinds: async () => [appKind, chatKind],
    sendToMember: async ({ addonId, targetId, notification }) => {
      const refused = options.refuseMember?.(targetId)
      if (refused !== undefined) return refused
      if (addonId === APP_ADDON) return app.send({ targetId, notification })
      chatMedia.push((notification.attachments ?? []).map((a) => a.mediaType))
      chats.push({ targetId, actionIds: (notification.actions ?? []).map((a) => a.id) })
      return { success: true }
    },
    readAlarmState: async () => null,
    ledger: new MemberLedger({ now }),
    now,
    logger,
  })

  const panel = options.panel
  const getDeviceName = options.deviceName ?? (async (): Promise<string> => 'Gate')
  const mintHost: MintButtonsHost = {
    rules: { get: () => options.rule },
    actionRunner: null,
    actionCatalog: { knownIds: () => new Set<string>() },
    actionTokens: tokens,
    deps: {
      dispatcher: { getDeviceName },
      mintActionUrl: async ({ id, expMs }) =>
        buildActionUrl({
          baseUrl: HUB,
          routePrefix: '/addon/x/nc-action',
          id,
          secret: 's',
          expMs,
        }),
    },
    logger,
    now,
    alarmPanel:
      panel === undefined ? null : { deviceId: panel.deviceId, availableModes: () => panel.modes },
    addonEventKinds: { get: () => undefined },
    actionStepsOf: () => undefined,
    texts,
    snoozeButtonLabel: (minutes, subject) => snoozeButtonLabel(mintHost, minutes, subject),
  }

  const dispatcher = new NcDispatcher({
    logger,
    listTargets: async () =>
      (await readNcTargets(instanceSourceOverApi(api), [appKind, chatKind, groupTargetKind()]))
        .targets,
    send: async (input) => {
      options.beforeSend?.()
      sends.push(input)
      const { attachments: _a, memberAttachments: _m, actions, ...rest } = input.notification
      const notification = {
        format: 'text' as const,
        ...rest,
        priority: rest.priority ?? 3,
        ...(actions === undefined ? {} : { actions: [...actions] }),
        ...(options.withMedia === true ? mediaOf(input) : {}),
      }
      const wire = { addonId: input.addonId, targetId: input.targetId, notification }
      return input.addonId === GROUP_ADDON ? groups.provider.send(wire) : app.send(wire)
    },
    getMediaForOwner: async () => [],
    getDeviceName,
    deliveryIndex: index,
    buildActions: (input) => mintButtons(mintHost, input),
    now,
    sleep: async () => undefined,
    ...(options.snoozeGate === undefined ? {} : { snoozeGate: options.snoozeGate }),
    ...options.dispatcher,
  })

  return {
    dispatcher,
    index,
    tokens,
    parked,
    sends,
    pushes,
    chats,
    chatMedia,
    logs,
    mintHost,
    open: (sealed) => openEnvelope(sealed, key.privateKey),
  }
}
