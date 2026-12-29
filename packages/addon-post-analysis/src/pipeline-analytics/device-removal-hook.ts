/**
 * pipeline-analytics' `device-removal-hook` (D865): a deleted device's events,
 * event media, tracks, faces/plates reads and linked-sensor events are removed
 * with it, instead of waiting for retention.
 *
 * It reuses the deletion paths the operator already has — `deleteDeviceEvents`
 * (motion + object + audio events and their media, audited as a prune with
 * reason `orphaned-device`) and `wipeAllAnalytics` (the whole-track cascade,
 * parked-object registries included). Enrolled galleries (identities, vehicles)
 * and the retrain dataset are NOT device data and stay: the cascade exempts the
 * former, and nothing here touches the latter.
 */
import { repointSelector, selectionEcho } from '@dominevo/types'
import type {
  DeviceDataEntry,
  DeviceReference,
  DeviceRemovedInput,
  DeviceRemovedResult,
  DeviceRepointedReference,
  DeviceRepointInput,
  DeviceRepointResult,
  DeviceUseResult,
  EventPruneCounts,
  IDeviceRemovalHookProvider,
  IScopedLogger,
  RepointSelector,
  TrackCascadeCounts,
} from '@dominevo/types'

export interface AnalyticsRemovalDeps {
  readonly logger: IScopedLogger
  readonly deleteDeviceEvents: (input: {
    deviceId: number
    reason: 'orphaned-device'
  }) => Promise<EventPruneCounts>
  readonly wipeAllAnalytics: (input: { deviceId: number }) => Promise<TrackCascadeCounts>
  /** Drop every linked-sensor event of the camera. */
  readonly evictSensorEvents: (deviceId: number, cutoffMs: number) => Promise<number>
  /** Events per device; throws when it could not be read. */
  readonly eventCountsByDevice: () => Promise<ReadonlyMap<number, number>>
  /** Distinct devices with a persisted track. */
  readonly trackDeviceIds: () => Promise<readonly number[]>
  /**
   * The notification centre's device rows (liveness, alerts, system state,
   * snooze counters, occupancy, groups, artifact index — D871). Counts per
   * store; throws when a collection could not be cleaned.
   */
  readonly removeNotificationRows: (deviceId: number) => Promise<Record<string, number>>
  /** The camera's discarded tracks and their media (planning#1377). Returns the rows removed. */
  readonly removeDiscardedTracks: (deviceId: number) => Promise<number>
  /** Devices holding discarded tracks, with the row count. */
  readonly discardedTrackCounts: () => Promise<ReadonlyMap<number, number>>
  /** The camera's parked-registry event rows (D1210). Returns the rows removed. */
  readonly removeParkedRegistryEvents: (deviceId: number) => Promise<number>
  /** Devices holding parked-registry events, with the row count. */
  readonly parkedRegistryEventCounts: () => Promise<ReadonlyMap<number, number>>
  /** The notification centre's per-device rows, per store. */
  readonly listNotificationData: () => Promise<readonly DeviceDataEntry[]>
  /**
   * What the notification centre's rules and mutes hold for the device, with
   * what its own prune would do. Throws when the centre cannot answer.
   */
  readonly describeNotificationUse: (deviceId: number) => Promise<readonly DeviceReference[]>
  /** Move the centre's rules and mutes `selects` accepts from one device onto another. Throws when it cannot answer. */
  readonly repointNotificationUse: (
    from: number,
    to: number,
    dryRun: boolean,
    selects: RepointSelector,
  ) => Promise<readonly DeviceRepointedReference[]>
}

export function createAnalyticsRemovalHook(deps: AnalyticsRemovalDeps): IDeviceRemovalHookProvider {
  return {
    onDeviceRemoved: async (input: DeviceRemovedInput): Promise<DeviceRemovedResult> => {
      const { deviceId } = input
      const events = await deps.deleteDeviceEvents({ deviceId, reason: 'orphaned-device' })
      const tracks = await deps.wipeAllAnalytics({ deviceId })
      const sensor = await deps.evictSensorEvents(deviceId, Number.MAX_SAFE_INTEGER)
      const notification = await deps.removeNotificationRows(deviceId)
      const discarded = await deps.removeDiscardedTracks(deviceId)
      const registryEvents = await deps.removeParkedRegistryEvents(deviceId)
      const counts = {
        ...notification,
        events: events.motion + events.object + events.audio,
        tracks: tracks.tracks,
        'track-events': tracks.events,
        media: tracks.media,
        faces: tracks.faces,
        plates: tracks.plates,
        embeddings: tracks.embeddings,
        'sensor-events': sensor,
        'discarded-tracks': discarded,
        'parked-registry-events': registryEvents,
      }
      const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
      if (total > 0) {
        deps.logger.info('pipeline-analytics: removed the data of a deleted device', {
          tags: { deviceId },
          meta: { counts, deletedAt: input.deletedAt },
        })
      }
      return { counts }
    },
    describeDeviceUse: async ({ deviceId }): Promise<DeviceUseResult> => {
      try {
        return {
          read: 'ok',
          error: null,
          references: [...(await deps.describeNotificationUse(deviceId))],
        }
      } catch (err: unknown) {
        return {
          read: 'failed',
          error: err instanceof Error ? err.message : String(err),
          references: [],
        }
      }
    },
    repointDeviceReferences: async (input: DeviceRepointInput): Promise<DeviceRepointResult> => {
      try {
        return {
          read: 'ok',
          error: null,
          references: [
            ...(await deps.repointNotificationUse(
              input.fromDeviceId,
              input.toDeviceId,
              input.dryRun,
              repointSelector(input),
            )),
          ],
          ...selectionEcho(input),
        }
      } catch (err: unknown) {
        return {
          read: 'failed',
          error: err instanceof Error ? err.message : String(err),
          references: [],
        }
      }
    },
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> => {
      const out: DeviceDataEntry[] = []
      for (const [deviceId, count] of await deps.eventCountsByDevice()) {
        if (count > 0 && Number.isInteger(deviceId) && deviceId > 0) {
          out.push({ store: 'events', deviceId, count })
        }
      }
      for (const deviceId of await deps.trackDeviceIds()) {
        if (Number.isInteger(deviceId) && deviceId > 0) {
          out.push({ store: 'tracks', deviceId, count: 1 })
        }
      }
      for (const [deviceId, count] of await deps.discardedTrackCounts()) {
        if (count > 0 && Number.isInteger(deviceId) && deviceId > 0) {
          out.push({ store: 'discarded-tracks', deviceId, count })
        }
      }
      for (const [deviceId, count] of await deps.parkedRegistryEventCounts()) {
        if (count > 0 && Number.isInteger(deviceId) && deviceId > 0) {
          out.push({ store: 'parked-registry-events', deviceId, count })
        }
      }
      for (const entry of await deps.listNotificationData()) {
        out.push({ ...entry, store: `notification-${entry.store}` })
      }
      return out
    },
  }
}
