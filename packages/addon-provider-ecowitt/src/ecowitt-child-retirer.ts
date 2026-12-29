/**
 * Retires the sensor devices that repeat a reading: the duplicates minted under the `gateway`
 * Container, and the children whose reading the weather station carries on its own slice.
 *
 * This is the ONE way such a child goes. While one is still to be retired its gateway is held
 * (`ecowittFacades.holdChildren`), so the Container does not answer a complete list and the kernel
 * does not prune the child before what names it has moved.
 */
import { type DeviceType, errMsg, type IScopedLogger } from '@dominevo/types'
import type { Sensor } from '@apocaliss92/nodewitt'
import { type DaylightDoor, releaseFromDaylight, type StationTarget } from './daylight-source.js'
import {
  type DuplicateScanRow,
  findDuplicateGatewaySensors,
  findStationReadingChildren,
  findWeatherStationId,
  restoredGatewayKeys,
} from './ecowitt-duplicate-sensors.js'
import { ecowittFacades } from './ecowitt-gateway.js'
import { stationFromLive } from './station-live.js'
import { stationSupplies } from './station-reading.js'

/** A live device of this addon, before its config is read. */
export interface RetirerDevice {
  readonly id: number
  readonly type: DeviceType
  readonly parentDeviceId: number | null
}

export interface ChildRetirerDeps {
  readonly logger: IScopedLogger
  /** The live Containers and sensors of this addon. */
  readonly devices: () => readonly RetirerDevice[]
  /** The rows saved at restore: a sensor the station no longer spawns is only there. */
  readonly savedRows: () => readonly DuplicateScanRow[]
  readonly loadConfig: (deviceId: number) => Promise<Record<string, unknown>>
  /** The normal device removal (tombstone). */
  readonly remove: (deviceId: number) => Promise<unknown>
  readonly daylight: DaylightDoor
}

export class EcowittChildRetirer {
  /** Gateways whose scan already saw sensor children (idempotent anyway). */
  readonly #scanned = new Set<string>()
  /** Sensor ids of the children kept until the station carries their reading, per gateway. */
  readonly #waiting = new Map<string, readonly string[]>()
  /** Gateways with a child that could not be retired: the next poll tries again. */
  readonly #retry = new Set<string>()
  /** Ids this process already removed, so a later scan over the saved rows skips them. */
  readonly #retired = new Set<number>()
  /** Why a child was kept, as last logged: a retry at every poll says it once. */
  readonly #keptFor = new Map<number, string>()
  readonly #lastScan = new Map<string, string>()
  #chain: Promise<void> = Promise.resolve()

  constructor(private readonly deps: ChildRetirerDeps) {}

  /** Before the saved devices are restored: hold the gateways that have a child still to retire. */
  holdSaved(): void {
    const rows = this.#savedRows()
    for (const gatewayKey of restoredGatewayKeys(rows)) {
      const own = rows.filter((row) => row.config['gatewayId'] === gatewayKey)
      if (findStationReadingChildren(own, () => false).waiting.length > 0) {
        ecowittFacades.holdChildren(gatewayKey)
      }
    }
  }

  /** True when this poll can retire something the last scan could not, or no scan ran yet. */
  due(gatewayKey: string, sensors: readonly Sensor[]): boolean {
    if (!this.#scanned.has(gatewayKey) || this.#retry.has(gatewayKey)) return true
    const { status } = stationFromLive(sensors)
    return (this.#waiting.get(gatewayKey) ?? []).some((id) => stationSupplies(status, id))
  }

  /** One scan at a time: two at once would move and remove the same child twice. */
  scan(gatewayKey: string): Promise<void> {
    const run = this.#chain.then(() => this.#scan(gatewayKey))
    this.#chain = run.catch(() => undefined)
    return run
  }

  #savedRows(): readonly DuplicateScanRow[] {
    return this.deps.savedRows().filter((row) => !this.#retired.has(row.id))
  }

  /** Every row of the gateway, or null when a config could not be read. */
  async #rows(gatewayKey: string): Promise<readonly DuplicateScanRow[] | null> {
    const rows: DuplicateScanRow[] = []
    for (const device of this.deps.devices()) {
      const config = await this.deps.loadConfig(device.id).catch((): null => null)
      if (config === null) {
        // A failed read removes nothing (D49); say so, or the retire looks like it never ran.
        this.deps.logger.warn('Ecowitt: retire scan skipped, a device config could not be read', {
          tags: { deviceId: device.id },
          meta: { gatewayKey },
        })
        return null
      }
      // Rows are already this addon's; a Container carries no `system`, only its gateway.
      if (config['gatewayId'] !== gatewayKey) continue
      rows.push({
        id: device.id,
        type: device.type,
        parentDeviceId: device.parentDeviceId,
        config,
      })
    }
    const live = new Set(rows.map((row) => row.id))
    const saved = this.#savedRows().filter(
      (row) => !live.has(row.id) && row.config['gatewayId'] === gatewayKey,
    )
    return [...rows, ...saved]
  }

  async #scan(gatewayKey: string): Promise<void> {
    const rows = await this.#rows(gatewayKey)
    if (rows === null) return
    const { duplicates, scanned } = findDuplicateGatewaySensors(rows)
    if (scanned > 0) this.#scanned.add(gatewayKey)
    const { status } = stationFromLive(ecowittFacades.getSensors(gatewayKey))
    const { retired, waiting } = findStationReadingChildren(rows, (sensorId) =>
      stationSupplies(status, sensorId),
    )
    this.#waiting.set(gatewayKey, waiting)
    const meta = {
      gatewayKey,
      rows: rows.length,
      scanned,
      duplicates,
      stationReadings: retired,
      waiting,
    }
    const seen = JSON.stringify(meta)
    if (this.#lastScan.get(gatewayKey) !== seen) {
      this.#lastScan.set(gatewayKey, seen)
      this.deps.logger.info('Ecowitt: retire scan', { meta })
    }
    const ids = [...new Set([...duplicates, ...retired])]
    if (ids.length > 0) ecowittFacades.holdChildren(gatewayKey)
    const stationId = findWeatherStationId(rows)
    const station =
      stationId === null ? null : { deviceId: stationId, hasLight: status.illuminance !== null }
    let kept = 0
    for (const id of ids) {
      if (!(await this.#retire(gatewayKey, id, station))) kept += 1
    }
    if (kept > 0) this.#retry.add(gatewayKey)
    else this.#retry.delete(gatewayKey)
    if (kept === 0 && waiting.length === 0) ecowittFacades.releaseChildren(gatewayKey)
  }

  /** True when the child is gone. */
  async #retire(gatewayKey: string, id: number, station: StationTarget | null): Promise<boolean> {
    const released = await releaseFromDaylight(this.deps.daylight, id, station)
    if (!released.free) return this.#keep(gatewayKey, id, released.reason)
    if (released.moved) {
      this.deps.logger.info('Ecowitt: the day and night setting now reads the station', {
        tags: { deviceId: id },
        meta: { gatewayKey, stationId: station?.deviceId },
      })
    }
    try {
      await this.deps.remove(id)
    } catch (err: unknown) {
      return this.#keep(gatewayKey, id, `the removal failed: ${errMsg(err)}`)
    }
    this.#retired.add(id)
    this.#keptFor.delete(id)
    this.deps.logger.info('Ecowitt: sensor retired, its reading is supplied by the station', {
      tags: { deviceId: id },
      meta: { gatewayKey },
    })
    return true
  }

  #keep(gatewayKey: string, id: number, reason: string): false {
    if (this.#keptFor.get(id) !== reason) {
      this.#keptFor.set(id, reason)
      this.deps.logger.warn('Ecowitt: sensor not retired yet, tried again at the next poll', {
        tags: { deviceId: id },
        meta: { gatewayKey, reason },
      })
    }
    return false
  }
}
