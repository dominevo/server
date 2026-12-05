/**
 * The operator's places (the `places` cap): a durable record kind `places`
 * plus the map settings the clients read. Membership is filled by the presence
 * engine (a later task); until then a device the store does not know answers
 * "nowhere known": no places, no fix time, no presence.
 */
import { randomUUID } from 'node:crypto'
import {
  type IPlacesProvider,
  type Place,
  type PlaceInput,
  PlaceInputSchema,
  type PlaceMembership,
  PlaceSchema,
  type PlacesMapSettings,
  type RecordsAccess,
} from '@dominevo/types'
import { orchestratorRecordKinds } from '../record-kinds.js'

export const DEFAULT_MAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const DEFAULT_MAP_ATTRIBUTION = '© OpenStreetMap contributors'
/** Empty = address search is off. */
export const DEFAULT_GEOCODER_URL = ''

const LOAD_LIMIT = 1_000

/** The cluster-setting values the map reads; any may be absent or blank. */
export interface MapSettingsValues {
  readonly mapTileUrl?: unknown
  readonly mapAttribution?: unknown
  readonly geocoderUrl?: unknown
}

/** A refused places write; `code` names the reason. */
export class PlacesError extends Error {
  constructor(
    readonly code: 'invalid-place' | 'duplicate-name',
    message: string,
  ) {
    super(message)
    this.name = 'PlacesError'
  }
}

export interface PlaceStoreDeps {
  readonly records: RecordsAccess
  readonly readMapSettings: () => Promise<MapSettingsValues>
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

export class PlaceStore implements IPlacesProvider {
  private readonly kind: ReturnType<RecordsAccess['kind']>
  private readonly readMapSettings: () => Promise<MapSettingsValues>

  constructor(deps: PlaceStoreDeps) {
    this.kind = deps.records.kind(orchestratorRecordKinds['places'])
    this.readMapSettings = deps.readMapSettings
  }

  async list(_input?: object): Promise<Place[]> {
    const page = await this.kind.query({ limit: LOAD_LIMIT })
    const places: Place[] = []
    for (const record of page.records) {
      const parsed = PlaceSchema.safeParse(record.data)
      if (parsed.success) places.push(parsed.data)
    }
    return places.toSorted((a, b) => a.name.localeCompare(b.name))
  }

  async upsert(input: PlaceInput): Promise<Place> {
    const parsed = PlaceInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new PlacesError('invalid-place', parsed.error.issues.map((i) => i.message).join('; '))
    }
    const wanted = parsed.data
    const id = wanted.id ?? randomUUID()
    const key = wanted.name.toLowerCase()
    const clash = (await this.list()).find((p) => p.id !== id && p.name.toLowerCase() === key)
    if (clash !== undefined) {
      throw new PlacesError('duplicate-name', `a place named "${clash.name}" already exists`)
    }
    const place: Place = { ...wanted, id }
    await this.kind.put({ id, data: place })
    return place
  }

  async remove({ id }: { readonly id: string }): Promise<{ removed: boolean }> {
    if ((await this.kind.get(id)) === null) return { removed: false }
    await this.kind.delete(id)
    return { removed: true }
  }

  async getMembership(_input: { readonly deviceId: string }): Promise<PlaceMembership> {
    // The presence engine fills this in; a device nobody has a fix for is nowhere known.
    return { placeIds: [], lastFixAt: null, presence: null }
  }

  async getMapSettings(_input?: object): Promise<PlacesMapSettings> {
    const values = await this.readMapSettings()
    const geocoder = textOr(values.geocoderUrl, DEFAULT_GEOCODER_URL)
    return {
      tileUrl: textOr(values.mapTileUrl, DEFAULT_MAP_TILE_URL),
      attribution: textOr(values.mapAttribution, DEFAULT_MAP_ATTRIBUTION),
      geocoderUrl: geocoder === '' ? null : geocoder,
    }
  }
}
