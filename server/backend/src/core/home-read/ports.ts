/**
 * The reads `home-read` is made of (planning#1665). In the hub each one is the CALLER's own call of
 * the method it names, so it passes that method's gate; a spec and the benchmark put a made-up home
 * behind the same slice.
 */
import type {
  Area,
  CalendarsReadCheckedResult,
  DeviceInfo,
  EventSearchResult,
  ISnapshotOrchestrator,
  WeatherForecastAnswer,
  WeatherPlace,
} from '@dominevo/types'

/**
 * The fields of a device this reads; the rest of the row (its settings above all) stays out. The
 * optional ones are not in the row of a person who sees only some devices.
 */
export type HomeDevice = Pick<
  DeviceInfo,
  | 'id'
  | 'name'
  | 'type'
  | 'location'
  | 'areaId'
  | 'online'
  | 'disabled'
  | 'isCamera'
  | 'parentDeviceId'
  | 'addonId'
  | 'lastSeenAt'
> &
  Partial<Pick<DeviceInfo, 'role' | 'features' | 'hasFunctionCap' | 'absorbed'>>
export type HomeArea = Pick<Area, 'id' | 'name'>
/** Device id (as text) → capability → its status; `null` = none reported. */
export type HomeStatuses = Readonly<Record<string, Readonly<Record<string, unknown>>>>
export type HomeSighting = Pick<
  NonNullable<EventSearchResult['tracks']>[number],
  'deviceId' | 'className' | 'firstSeen'
>
export interface HomeSightings {
  readonly items: readonly HomeSighting[]
  /** The cameras whose events could not be read. */
  readonly unreadCameraIds: readonly number[]
  /** Matches the read left out. */
  readonly leftOut: number
  /** Whether the window held more than was looked at; `null` = not known. */
  readonly mayBeMore: boolean | null
}

type SnapshotLink = Awaited<ReturnType<ISnapshotOrchestrator['getSnapshotLinks']>>[number]

/** What the hub says of the picture of one camera. Its address is not among it: that is for an app alone. */
export interface HomePictureRead extends Pick<SnapshotLink, 'capturedAt' | 'ageMs' | 'battery'> {
  readonly state: SnapshotLink['stateReason']
}

export interface HomeReads {
  /** `deviceManager.listAll`: the devices this person sees. */
  devices(): Promise<readonly HomeDevice[]>
  /** `deviceManager.listAreas`. */
  areas(): Promise<readonly HomeArea[]>
  /** `deviceManager.listDeviceIdsByCaps`: the devices that have at least one of these. */
  devicesWith(caps: readonly string[]): Promise<readonly number[]>
  /** `deviceManager.getDeviceStatusAggregateBatch`. */
  statuses(deviceIds: readonly number[], caps: readonly string[]): Promise<HomeStatuses>
  /** Which of these lamps and plain switches this person may switch, by `switch.setState`'s own gate. */
  switchable(deviceIds: readonly number[]): Promise<ReadonlySet<number>>
  /** `pipelineAnalytics.searchEvents`: what the cameras named saw, not what was heard or switched. */
  sightings(input: {
    readonly cameraIds: readonly number[]
    readonly what: string | null
    readonly minutes: number
  }): Promise<HomeSightings>
  /**
   * `snapshot.getSnapshotLinks` for one camera, as the pages of the cameras ask it: it takes a new
   * picture where they would, and wakes nothing. `null` = this person may not see it.
   */
  picture(cameraId: number): Promise<HomePictureRead | null>
  /** `weatherForecast.listPlaces`: the home, the places of the house and the person's own. */
  weatherPlaces(): Promise<readonly WeatherPlace[]>
  /** `weatherForecast.getForecast`, today and tomorrow; `null` = the home. */
  forecast(placeId: string | null): Promise<WeatherForecastAnswer>
  /** `calendarsRead.listEventsChecked`. */
  calendar(fromMs: number, toMs: number): Promise<CalendarsReadCheckedResult>
}
