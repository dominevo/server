/** Rows and targets of a notification about several cameras (D1321). Invented ids throughout. */
import type { IScopedLogger, MediaFile, NcLinkedCameraMode } from '@dominevo/types'
import sharp from 'sharp'
import { makeTestMediaFile } from '../../../__tests__/support/media-file.js'
import type { NcConfirmGateInput } from '../../confirm-gate.js'
import {
  NcDispatcher,
  type NcDispatcherDeps,
  type NcSendInput,
  type NcTargetRef,
} from '../../dispatcher.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../../outbox.js'

export const T0 = 1_753_000_000_000
export const MOSAIC = 'nc-mosaic:m'
export const OWNERS = { 101: 'nc-linked:a', 102: 'nc-linked:b', 103: 'nc-linked:c' } as const

export interface LoggedLine {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly msg: string
  readonly deviceId: unknown
  readonly meta: Record<string, unknown>
}

interface LogExtras {
  readonly tags?: Record<string, unknown>
  readonly meta?: Record<string, unknown>
}

export function recordingLogger(): {
  readonly logger: IScopedLogger
  readonly lines: LoggedLine[]
} {
  const lines: LoggedLine[] = []
  const at =
    (level: LoggedLine['level']) =>
    (msg: string, extras?: LogExtras): void => {
      lines.push({ level, msg, deviceId: extras?.tags?.['deviceId'], meta: extras?.meta ?? {} })
    }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

export const ONE_PICTURE: NcTargetRef = {
  id: 'tgt-one',
  addonId: 'notifiers',
  name: 'takes one',
  kind: 'one-picture',
  enabled: true,
}

export const SEVERAL: NcTargetRef = {
  id: 'tgt-several',
  addonId: 'notifiers',
  name: 'takes several',
  kind: 'several-pictures',
  enabled: true,
  attachmentRoom: { max: 10, mediaTypes: ['image', 'gif', 'video', 'audio'] },
}

export function groupOf(...members: readonly NcTargetRef[]): NcTargetRef {
  return {
    id: 'tgt-group',
    addonId: 'core-notifier',
    name: 'group',
    kind: 'group',
    enabled: true,
    memberIds: members.map((m) => m.id),
  }
}

/** The row of a device linked to three cameras; the rule stored `stored`, or nothing. */
export function linkedRow(
  target: NcTargetRef,
  stored?: NcLinkedCameraMode,
  payload: Partial<NcOutboxPayload> = {},
): NcOutboxEntry {
  const cameras = [
    { ownerId: OWNERS[101], cameraId: 101 },
    { ownerId: OWNERS[102], cameraId: 102 },
    { ownerId: OWNERS[103], cameraId: 103 },
  ]
  return {
    id: `rule-1:sev-1:${target.id}`,
    ruleId: 'rule-1',
    targetId: target.id,
    deviceId: 101,
    recordKind: 'device-event',
    recordId: 'sev-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: T0,
    updatedAt: T0,
    payload: {
      ruleName: 'A door opened',
      delivery: 'immediate',
      priority: 3,
      media: 'best',
      ...(stored === undefined ? {} : { mediaLinkedCameras: stored }),
      subject: {
        deviceId: 101,
        className: 'contact',
        zones: [],
        timestamp: T0,
        linkedCameraIds: [101, 102, 103],
        analysisTiles: cameras,
        linkedMedia: { mosaicOwnerId: MOSAIC, cameras },
        // What a row is frozen with: the stored mode, the mosaic when the rule stored none.
        ...(stored === 'each'
          ? { trackId: OWNERS[101], extraStills: cameras.slice(1) }
          : { trackId: MOSAIC }),
      },
      ...payload,
    },
  }
}

/** The owners of `count` linked cameras' photographs, in order. */
export function ownersOf(count: number): readonly string[] {
  return Array.from({ length: count }, (_, i) => `nc-linked:x${String(i)}`)
}

/** The row of a device linked to `count` cameras, 101 onwards. */
export function rowOfCameras(
  target: NcTargetRef,
  count: number,
  payload: Partial<NcOutboxPayload> = {},
): NcOutboxEntry {
  const row = linkedRow(target, undefined, payload)
  const cameras = ownersOf(count).map((ownerId, i) => ({ ownerId, cameraId: 101 + i }))
  return {
    ...row,
    payload: {
      ...row.payload,
      subject: {
        ...row.payload.subject,
        linkedCameraIds: cameras.map((c) => c.cameraId),
        analysisTiles: cameras,
        linkedMedia: { mosaicOwnerId: MOSAIC, cameras },
      },
    },
  }
}

/** The width in a JPEG's frame header: what tells one owner's picture from another's here. */
function jpegWidth(bytes: Buffer): number {
  let at = 2
  while (at + 8 < bytes.length) {
    const marker = bytes[at + 1] ?? 0
    if (marker >= 0xc0 && marker <= 0xc3) return bytes.readUInt16BE(at + 7)
    at += 2 + bytes.readUInt16BE(at + 2)
  }
  return 0
}

/** A picture whose WIDTH names its owner, so it is still told apart once it was drawn on. */
async function jpeg(width: number): Promise<string> {
  const bytes = await sharp({
    create: { width, height: 32, channels: 3, background: { r: 90, g: 90, b: 90 } },
  })
    .jpeg()
    .toBuffer()
  return bytes.toString('base64')
}

export interface PicturesHarness {
  readonly dispatcher: NcDispatcher
  readonly sends: NcSendInput[]
  readonly lines: LoggedLine[]
  /** Every media owner read, in order. */
  readonly reads: string[]
  readonly gateCalls: NcConfirmGateInput[]
  /** The owner whose picture an attachment holds. */
  readonly ownerOf: (bytes: Uint8Array | undefined) => string | undefined
}

export interface PicturesHarnessOptions {
  readonly targets: readonly NcTargetRef[]
  readonly owners: readonly string[]
  readonly missing?: readonly string[]
  readonly confirmed?: (ownerId: string | undefined) => boolean
  readonly deps?: Partial<NcDispatcherDeps>
}

export async function picturesHarness(options: PicturesHarnessOptions): Promise<PicturesHarness> {
  const { logger, lines } = recordingLogger()
  const sends: NcSendInput[] = []
  const reads: string[] = []
  const gateCalls: NcConfirmGateInput[] = []
  const missing = new Set(options.missing ?? [])
  const pictures = new Map(
    await Promise.all(
      options.owners.map(async (owner, i) => [owner, await jpeg(64 + i * 32)] as const),
    ),
  )
  const media = (owner: string): readonly MediaFile[] => {
    const base64 = pictures.get(owner)
    if (base64 === undefined || missing.has(owner)) return []
    return (['keyFrameSmall', 'keyFrame', 'fullFrame'] as const).map((kind, i) =>
      makeTestMediaFile({
        mediaId: 9000 + i,
        kind,
        base64,
        sizeBytes: base64.length,
        timestamp: T0,
      }),
    )
  }
  const widths = new Map(
    options.owners.map((owner) => [
      jpegWidth(Buffer.from(pictures.get(owner) ?? '', 'base64')),
      owner,
    ]),
  )
  const ownerOf = (bytes: Uint8Array | undefined): string | undefined =>
    bytes === undefined ? undefined : widths.get(jpegWidth(Buffer.from(bytes)))
  const dispatcher = new NcDispatcher({
    logger,
    listTargets: async () => options.targets,
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async (_kind, ownerId) => {
      reads.push(ownerId)
      return media(ownerId)
    },
    getDeviceName: async (id) => `Camera ${String(id)}`,
    now: () => T0 + 500,
    sleep: async () => undefined,
    ...(options.confirmed === undefined
      ? {}
      : {
          confirmGate: async (input: NcConfirmGateInput) => {
            gateCalls.push(input)
            const seen = options.confirmed?.(ownerOf(input.image?.bytes)) === true
            return {
              decision: seen ? ('confirmed' as const) : ('suppressed' as const),
              reason: seen ? 'seen' : 'not seen',
              latencyMs: 1,
              at: T0,
            }
          },
        }),
    ...options.deps,
  })
  return { dispatcher, sends, lines, reads, gateCalls, ownerOf }
}

export interface ShippedAttachment {
  readonly mediaType: string
  readonly bytes?: Uint8Array
}

/** The owners of the pictures a list of attachments holds, in order. */
export function shippedOwners(
  h: PicturesHarness,
  attachments: readonly ShippedAttachment[] | undefined,
): readonly (string | undefined)[] {
  return (attachments ?? []).filter((a) => a.mediaType === 'image').map((a) => h.ownerOf(a.bytes))
}
