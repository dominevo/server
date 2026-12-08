/**
 * The operator's places (the `places` cap): a durable record kind `places`
 * plus the map settings the clients read. Membership is filled by the presence
 * engine (a later task); until then a device the store does not know answers
 * "nowhere known": no places, no fix time, no presence.
 */
import { randomUUID } from 'node:crypto'
import {
  type IPlacesProvider,
  type IScopedLogger,
  type Place,
  type PlaceInput,
  PlaceInputSchema,
  type PlaceMembership,
  PlaceSchema,
  type PlacesMapSettings,
  PLACE_DUPLICATE_NAME_CODE,
  PLACE_INVALID_CODE,
  type RecordsAccess,
  userError,
} from '@dominevo/types'
import { orchestratorRecordKinds } from '../record-kinds.js'

export const DEFAULT_MAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const DEFAULT_MAP_ATTRIBUTION = '© OpenStreetMap contributors'
/**
 * The address search a hub uses until the operator changes it. An operator who CLEARED the field
 * stored `''`, which stays "off": only an absent value (never set, or unset) takes this default.
 */
export const DEFAULT_GEOCODER_URL = 'https://nominatim.openstreetmap.org/search'

const LOAD_LIMIT = 1_000

/** The cluster-setting values the map reads; any may be absent or blank. */
export interface MapSettingsValues {
  readonly mapTileUrl?: unknown
  readonly mapAttribution?: unknown
  readonly geocoderUrl?: unknown
}

export interface PlaceStoreDeps {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly readMapSettings: () => Promise<MapSettingsValues>
  /** The presence engine's answer for a device; absent = nowhere known. */
  readonly readMembership?: (deviceId: number) => Promise<PlaceMembership>
  /** Called after a place was added, edited or deleted. */
  readonly onPlacesChanged?: () => void
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

/** An absent / non-text geocoder takes the default; a stored blank string means search off. */
function geocoderOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : DEFAULT_GEOCODER_URL
}

export class PlaceStore implements IPlacesProvider {
  private readonly kind: ReturnType<RecordsAccess['kind']>
  private readonly readMapSettings: () => Promise<MapSettingsValues>
  private readonly logger: IScopedLogger
  private readonly readMembership: PlaceStoreDeps['readMembership']
  private readonly onPlacesChanged: PlaceStoreDeps['onPlacesChanged']

  constructor(deps: PlaceStoreDeps) {
    this.logger = deps.logger
    this.kind = deps.records.kind(orchestratorRecordKinds['places'])
    this.readMapSettings = deps.readMapSettings
    this.readMembership = deps.readMembership
    this.onPlacesChanged = deps.onPlacesChanged
  }

  async list(_input?: object): Promise<Place[]> {
    const page = await this.kind.query({ limit: LOAD_LIMIT })
    const places: Place[] = []
    for (const record of page.records) {
      const parsed = PlaceSchema.safeParse(record.data)
      if (parsed.success) {
        places.push(parsed.data)
      } else {
        this.logger.warn('place record skipped: it does not match the place schema', {
          meta: { recordId: record.id, issues: parsed.error.issues.map((i) => i.message) },
        })
      }
    }
    if (page.nextCursor !== null) {
      this.logger.warn('place list truncated: more places exist than the load limit', {
        meta: { limit: LOAD_LIMIT },
      })
    }
    return places.toSorted((a, b) => a.name.localeCompare(b.name))
  }

  async upsert(input: PlaceInput): Promise<Place> {
    const parsed = PlaceInputSchema.safeParse(input)
    if (!parsed.success) {
      const reason = parsed.error.issues.map((i) => i.message).join('; ')
      throw userError(PLACE_INVALID_CODE, { reason }, `invalid place: ${reason}`)
    }
    const wanted = parsed.data
    const id = wanted.id ?? randomUUID()
    const key = wanted.name.toLowerCase()
    const clash = (await this.list()).find((p) => p.id !== id && p.name.toLowerCase() === key)
    if (clash !== undefined) {
      throw userError(
        PLACE_DUPLICATE_NAME_CODE,
        { name: clash.name },
        `a place named "${clash.name}" already exists`,
      )
    }
    const place: Place = { ...wanted, id }
    await this.kind.put({ id, data: place })
    this.onPlacesChanged?.()
    return place
  }

  async remove({ id }: { readonly id: string }): Promise<{ removed: boolean }> {
    if ((await this.kind.get(id)) === null) return { removed: false }
    await this.kind.delete(id)
    this.onPlacesChanged?.()
    return { removed: true }
  }

  async getMembership(input: { readonly deviceId: string }): Promise<PlaceMembership> {
    const deviceId = Number(input.deviceId)
    // A device nobody has a fix for is nowhere known.
    if (this.readMembership === undefined || !Number.isInteger(deviceId)) {
      return { placeIds: [], lastFixAt: null, presence: null }
    }
    return this.readMembership(deviceId)
  }

  async getMapSettings(_input?: object): Promise<PlacesMapSettings> {
    const values = await this.readMapSettings()
    const geocoder = geocoderOf(values.geocoderUrl)
    return {
      tileUrl: textOr(values.mapTileUrl, DEFAULT_MAP_TILE_URL),
      attribution: textOr(values.mapAttribution, DEFAULT_MAP_ATTRIBUTION),
      geocoderUrl: geocoder === '' ? null : geocoder,
    }
  }
}
