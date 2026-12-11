/**
 * The durable half of a sensor dwell (planning#1145): one row per open episode,
 * `{ since, firedCount, lastFiredAt }` under the `(ruleId, sensorId)` key.
 *
 * WRITE-THROUGH, like occupancy: an episode that exists only in RAM would, after
 * a restart, start over from the slice (harmless for `since`, which the slice
 * restates) but would also forget how many notices were sent — and a notice sent
 * twice is the failure this ledger exists to prevent. A failed write is a throw
 * the caller handles, never a phantom episode.
 *
 * A row is removed when its episode ends, when its rule stops watching it, and by
 * the device-removal hook (D865, `device-removal.ts`).
 */
import type { IScopedLogger } from '@dominevo/types'
import { DurableLedger, type DurableLedgerSpec } from '../durable/durable-ledger.js'
import type { DurableKindDeps } from '../durable/durable-wiring.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'
import { type DwellEpisode, dwellEpisodeKey } from './sensor-dwell-watcher.js'

/**
 * @durable class=ledger owner=notification-center
 *   write="a dwell episode starts, a notice fires, or it ends (row deleted), write-through"
 *   retention="deleted when the episode ends or its rule stops watching it; removed with its device"
 */
const NC_SENSOR_DWELL_COLLECTION = 'notification-center:sensor-dwell'

const NC_SENSOR_DWELL_COLUMNS = [
  { name: 'key', type: 'TEXT' as const, primaryKey: true, notNull: true },
  { name: 'deviceId', type: 'INTEGER' as const, notNull: true },
  { name: 'ruleId', type: 'TEXT' as const, notNull: true },
  { name: 'kind', type: 'TEXT' as const, notNull: true },
  { name: 'since', type: 'INTEGER' as const, notNull: true },
  { name: 'firedCount', type: 'INTEGER' as const, notNull: true },
  { name: 'lastFiredAt', type: 'INTEGER' as const, notNull: true },
  // Added after the first release: an older row reads 0 (the first shower).
  { name: 'gateEpoch', type: 'INTEGER' as const, notNull: true, defaultValue: 0 },
  { name: 'notified', type: 'INTEGER' as const, notNull: true, defaultValue: 0 },
  { name: 'gateFalseSince', type: 'INTEGER' as const, notNull: true, defaultValue: 0 },
] as const

const NC_SENSOR_DWELL_INDEXES = [
  { name: 'idx_nc_sensor_dwell_device', columns: ['deviceId'] as const },
] as const

export interface SensorDwellStoreDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
}

function recordToEpisode(key: string, data: Record<string, unknown>): DwellEpisode | null {
  const sensorId = Number(data['deviceId'])
  const since = Number(data['since'])
  const firedCount = Number(data['firedCount'])
  const lastFiredAt = Number(data['lastFiredAt'])
  const gateEpoch = Number(data['gateEpoch'] ?? 0)
  const gateFalseSince = Number(data['gateFalseSince'] ?? 0)
  // A row written before the column existed: a count above zero IS a delivered notice.
  const notified = Number(data['notified'] ?? 0) === 1 || firedCount > 0
  const ruleId = data['ruleId']
  const kind = data['kind']
  if (typeof ruleId !== 'string' || typeof kind !== 'string') return null
  if (![sensorId, since, firedCount, lastFiredAt, gateEpoch, gateFalseSince].every(Number.isFinite))
    return null
  if (dwellEpisodeKey(ruleId, sensorId) !== key) return null
  return {
    ruleId,
    sensorId,
    kind,
    since,
    firedCount,
    lastFiredAt,
    gateEpoch,
    notified,
    gateFalseSince,
    clearReads: 0,
  }
}

const NC_SENSOR_DWELL_SPEC: DurableLedgerSpec<DwellEpisode> = {
  collection: NC_SENSOR_DWELL_COLLECTION,
  columns: NC_SENSOR_DWELL_COLUMNS,
  indexes: NC_SENSOR_DWELL_INDEXES,
  writeMode: 'write-through',
  keyOf: (row) => dwellEpisodeKey(row.ruleId, row.sensorId),
  toValue: (row) => ({
    deviceId: row.sensorId,
    ruleId: row.ruleId,
    kind: row.kind,
    since: row.since,
    firedCount: row.firedCount,
    lastFiredAt: row.lastFiredAt,
    gateEpoch: row.gateEpoch,
    notified: row.notified ? 1 : 0,
    gateFalseSince: row.gateFalseSince,
  }),
  fromRecord: recordToEpisode,
  deviceIdOf: (row) => row.sensorId,
}

export class SensorDwellStore {
  private readonly ledger: DurableLedger<DwellEpisode>

  constructor(deps: SensorDwellStoreDeps) {
    this.ledger = new DurableLedger({
      spec: NC_SENSOR_DWELL_SPEC,
      kind: deps.records.kind(ncDurableRecordKinds['sensor-dwell']),
      logger: deps.logger,
    })
  }

  /** The open episodes, for the boot re-arm. A store error yields what is mirrored (nothing). */
  load(): Promise<readonly DwellEpisode[]> {
    return this.ledger.load()
  }

  hasAnswered(): boolean {
    return this.ledger.hasAnswered()
  }

  put(episode: DwellEpisode): Promise<void> {
    return this.ledger.put(episode)
  }

  forget(episode: DwellEpisode): Promise<void> {
    return this.ledger.forget(dwellEpisodeKey(episode.ruleId, episode.sensorId))
  }

  /** Drop a deleted device's mirrored rows (the durable ones go by `deleteWhere`, D871). */
  evictDevice(deviceId: number): number {
    return this.ledger.evictDevice(deviceId)
  }
}
