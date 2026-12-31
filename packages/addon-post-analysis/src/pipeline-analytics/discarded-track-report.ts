/**
 * The per-camera report on discarded tracks and the labelling queue (planning#1377).
 * The rule itself is `discard-bar-proposal.ts`; this reads what it is fed.
 */
import type { DiscardedTrack, DiscardReportRow, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import { admittingBar, discardReportRow, type GateBarInForce } from './discard-bar-proposal.js'
import type { DiscardedTrackStore } from './store/discarded-track-store.js'
import { DISCARDED_TRACK_OWNER_KIND, type MediaStore } from './store/media-store.js'

export interface DiscardReportDeps {
  readonly store: DiscardedTrackStore
  readonly mediaStore: Pick<MediaStore, 'listInfoByOwner'>
  /** The camera's gate settings, read fresh. THROWS when they cannot be read. */
  readonly gateSettings: (deviceId: number) => Promise<GateBarInForce>
  readonly logger: IScopedLogger
}

async function gateOf(deps: DiscardReportDeps, deviceId: number): Promise<GateBarInForce | null> {
  try {
    return await deps.gateSettings(deviceId)
  } catch (err) {
    deps.logger.warn('discard report: the gate settings could not be read', {
      tags: { deviceId },
      meta: { error: errMsg(err) },
    })
    return null
  }
}

async function devicesOf(
  deps: DiscardReportDeps,
  deviceId: number | undefined,
): Promise<readonly number[]> {
  if (deviceId !== undefined) return [deviceId]
  return [...(await deps.store.countByDevice()).keys()].sort((a, b) => a - b)
}

export async function buildDiscardReport(
  deps: DiscardReportDeps,
  input: { readonly deviceId?: number | undefined },
): Promise<readonly DiscardReportRow[]> {
  const rows: DiscardReportRow[] = []
  for (const deviceId of await devicesOf(deps, input.deviceId)) {
    rows.push(
      discardReportRow(
        deviceId,
        await deps.store.recordsOf(deviceId),
        await gateOf(deps, deviceId),
      ),
    )
  }
  return rows
}

interface QueueEntry {
  readonly track: DiscardedTrack
  /** How far under the bar; `null` = no lower bar would change it. */
  readonly under: number | null
}

/** Nearest under the bar first, then everything else newest first. */
function queueOrder(a: QueueEntry, b: QueueEntry): number {
  if (a.under !== null && b.under !== null) return a.under - b.under
  if (a.under !== null) return -1
  if (b.under !== null) return 1
  return b.track.lastSeen - a.track.lastSeen
}

export async function buildDiscardLabelQueue(
  deps: DiscardReportDeps,
  input: { readonly deviceId?: number | undefined; readonly limit: number },
): Promise<readonly DiscardedTrack[]> {
  const entries: QueueEntry[] = []
  for (const deviceId of await devicesOf(deps, input.deviceId)) {
    const gate = await gateOf(deps, deviceId)
    for (const track of await deps.store.recordsOf(deviceId)) {
      if (track.discard.label !== undefined) continue
      // With the settings unreadable, the bar the birth faced is the only one known.
      const bar = gate?.minConfidence ?? track.discard.appliedMinConfidence
      const score = admittingBar(track, bar)
      const under = bar !== undefined && score !== null && score < bar ? bar - score : null
      entries.push({ track, under })
    }
  }
  const out: DiscardedTrack[] = []
  for (const { track } of entries.sort(queueOrder)) {
    if (out.length >= input.limit) break
    const media = await deps.mediaStore.listInfoByOwner(
      DISCARDED_TRACK_OWNER_KIND,
      track.trackId,
      track.deviceId,
    )
    if (media.some((m) => m.kind === 'keyFrame')) out.push(track)
  }
  return out
}
