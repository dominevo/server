/**
 * `notification-rules.getOwnHistory` — the notifications the calling DEVICE credential's own
 * phone was sent (planning#1344). A view over the delivered rows of that device's app target in
 * the durable outbox, nothing else: no read / dismissed state is kept anywhere.
 *
 * The device is the credential's binding stamped by the hub, never an input, so another
 * device's rows are unreachable by construction. Rows delivered through a group or bucket the
 * device belongs to are NOT listed (the outbox row names the group's target, not the device).
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  appTargetId,
  NC_OWN_HISTORY_LIMIT_DEFAULT,
  type CapCaller,
  type IScopedLogger,
  type NcOwnHistoryEntry,
  type NcOwnHistoryResult,
} from '@dominevo/types'
import { deliveryMediaPaths, type NcDeliveryIndex } from './delivery-index.js'
import type { OwnHistoryPage, OwnHistoryQuery } from './own-history.js'

/** Width a list thumbnail is asked at (`?w=`, the delivery media route clamps it). */
export const NC_OWN_HISTORY_THUMB_WIDTH = 256

const CursorSchema = z.tuple([z.number().finite(), z.string().min(1).optional()])

/** Where the next page starts: the fire time (inclusive) and, past a held row, that row's id. */
interface Position {
  readonly until: number
  readonly untilId?: string
}

function encodeCursor(position: Position): string {
  const tuple =
    position.untilId === undefined ? [position.until] : [position.until, position.untilId]
  return Buffer.from(JSON.stringify(tuple)).toString('base64url')
}

/** A cursor this module did not write is refused by name, never read as "the first page". */
export function decodeOwnHistoryCursor(raw: string): Position {
  try {
    const parsed = CursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')))
    return {
      until: parsed[0],
      ...(parsed[1] !== undefined ? { untilId: parsed[1] } : {}),
    }
  } catch {
    throw new Error('notification-rules.getOwnHistory: the cursor is not one this hub issued')
  }
}

export interface OwnHistoryInput {
  readonly cursor?: string
  readonly limit?: number
  readonly locale?: string
  readonly ifChangedSince?: string
  readonly caller?: CapCaller
}

export interface DeviceOwnHistoryDeps {
  /** The delivery history narrowed to the targets named (`NotificationCenter.listOwnHistory`). */
  readonly listOwnHistory: (
    ownTargetIds: () => Promise<readonly string[]>,
    query: OwnHistoryQuery,
  ) => Promise<OwnHistoryPage>
  readonly deliveryIndex?: Pick<NcDeliveryIndex, 'lookup'>
  readonly logger: IScopedLogger
}

/** The relative media path of the first still a delivery holds for this person, or undefined. */
function thumbnailOf(
  index: DeviceOwnHistoryDeps['deliveryIndex'],
  deliveryId: string,
  userId: string,
): string | undefined {
  if (index === undefined) return undefined
  const found = index.lookup(deliveryId, userId)
  if (!found.ok) return undefined
  const kinds = found.record.media.map((item) => item.kind)
  const at = kinds.indexOf('still')
  if (at < 0) return undefined
  const path = deliveryMediaPaths(deliveryId, kinds)[at]
  return path === undefined ? undefined : `${path}?w=${NC_OWN_HISTORY_THUMB_WIDTH}`
}

function revisionOf(
  locale: string | undefined,
  entries: readonly NcOwnHistoryEntry[],
  nextCursor: string | undefined,
): string {
  return createHash('sha1')
    .update(JSON.stringify([locale ?? null, entries, nextCursor ?? null]))
    .digest('base64url')
}

export async function readDeviceOwnHistory(
  deps: DeviceOwnHistoryDeps,
  input: OwnHistoryInput,
): Promise<NcOwnHistoryResult> {
  const caller = input.caller
  const deviceId = caller?.deviceBinding
  if (caller === undefined || deviceId === undefined) {
    throw new Error(
      'notification-rules.getOwnHistory is read with a device credential: this call carries none',
    )
  }
  const from = input.cursor === undefined ? undefined : decodeOwnHistoryCursor(input.cursor)
  const limit = input.limit ?? NC_OWN_HISTORY_LIMIT_DEFAULT
  const targetId = appTargetId(deviceId)
  let page: OwnHistoryPage
  try {
    // One more than asked: its presence is how a next page is known to exist.
    page = await deps.listOwnHistory(async () => [targetId], {
      targetIds: [targetId],
      statuses: ['sent'],
      ...(from !== undefined ? { until: from.until } : {}),
      ...(from?.untilId !== undefined ? { untilId: from.untilId } : {}),
      limit: limit + 1,
    })
  } catch (err: unknown) {
    deps.logger.warn('own history read failed', {
      tags: { deviceId },
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
    throw err
  }
  // A row folded into a group summary was never a notification of its own.
  const rows = page.entries.filter((row) => row.groupedInto === undefined)
  const held = rows.slice(0, limit)
  const entries: NcOwnHistoryEntry[] = held.map((row) => {
    const sys = row.subject.systemEvent
    const thumbnail = thumbnailOf(deps.deliveryIndex, row.id, caller.userId)
    return {
      id: row.id,
      at: row.createdAt,
      title: row.title ?? sys?.title ?? row.ruleName,
      body: row.body ?? sys?.body ?? row.subject.label ?? row.subject.className,
      ...(row.deviceId > 0 ? { deviceId: row.deviceId } : {}),
      kind: row.recordKind,
      ...(thumbnail !== undefined ? { thumbnail } : {}),
    }
  })
  const last = held[held.length - 1]
  let nextCursor: string | undefined
  if (rows.length > limit && last !== undefined) {
    nextCursor = encodeCursor({ until: last.createdAt, untilId: last.id })
  } else if (page.resumeUntil !== undefined) {
    nextCursor = encodeCursor({ until: page.resumeUntil })
  } else if (page.truncated) {
    deps.logger.warn('own history: the scan stopped inside one millisecond of rows', {
      tags: { deviceId },
    })
  }
  const revision = revisionOf(input.locale, entries, nextCursor)
  if (input.ifChangedSince === revision) return { unchanged: true }
  return {
    unchanged: false,
    revision,
    entries,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
  }
}
