/**
 * The rooms of the house as the hub gives them to who is asking: only what that person may see, and a
 * room with nothing for them is not in it. A widget of a room keeps the id of the room alone: which
 * devices it has, its name and its icon come from here each time, so they follow the house.
 */
import {
  EventCategory,
  type TileContainer,
  type TileLocation,
  type TileSections,
} from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { useLiveEvent, useTrpcClient } from '@dominevo/ui-library'
import { type QueryKey, type UseQueryResult, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { mainChildOf } from '../model/containers'
import { textSetting } from '../widgets/widget-props'
import { type LiveReadOptions, useLiveRead } from './live-read'
import { isNotOnThisHub, NOT_READY_RETRY } from './read-errors'

/** Which devices a room has changes rarely, and most changes are told: this covers the others. */
export const STRUCTURE_READ_MS = 5 * 60_000
/** Adding an integration changes many devices in a row. */
const APART_MS = 5_000

export const ROOM_WIDGETS: ReadonlySet<string> = new Set(['room', 'room-lights'])

export const roomIdOf = (widget: DashboardWidget): string | undefined =>
  widget.source === 'core' && ROOM_WIDGETS.has(widget.widgetId)
    ? textSetting(widget, 'roomId')
    : undefined

const roomsKey = (callerId: string) => ['dashboards', callerId, 'rooms'] as const

export function useRooms(callerId: string, enabled = true): UseQueryResult<TileSections> {
  const client = useTrpcClient()
  return useQuery({
    queryKey: roomsKey(callerId),
    queryFn: () => client.deviceTiles.listSections.query({}),
    enabled,
    networkMode: 'always',
    refetchInterval: STRUCTURE_READ_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    ...NOT_READY_RETRY,
  })
}

const NO_CONTAINERS: readonly TileContainer[] = []

/**
 * The containers this person may see. None until the hub answers: until then, and without an answer,
 * a device goes by its own name.
 */
export const useContainers = (callerId: string, enabled = true): readonly TileContainer[] =>
  useRooms(callerId, enabled).data?.containers ?? NO_CONTAINERS

/**
 * The device to put on the page for the one that was chosen, as the hub says it now: a container was
 * perhaps made, or given another main child, since the page was opened.
 */
export function useMainChild(callerId: string): (deviceId: number) => Promise<number> {
  const client = useTrpcClient()
  const queries = useQueryClient()
  return useCallback(
    async (deviceId) => {
      try {
        const { containers } = await queries.fetchQuery({
          queryKey: roomsKey(callerId),
          queryFn: () => client.deviceTiles.listSections.query({}),
          networkMode: 'always',
        })
        return mainChildOf(containers, deviceId)
      } catch (error) {
        // The hub draws a container as its main child, so the widget looks the same. The browser
        // console is the only log a page has.
        console.warn(`[dashboards] the main child of device ${deviceId} could not be read`, error)
        return deviceId
      }
    },
    [client, queries, callerId],
  )
}

export interface Room {
  readonly id: string
  readonly name: string
  readonly icon: string
  readonly deviceIds: readonly number[]
}

export type RoomRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  /** The hub is older than this page. */
  | { readonly status: 'needs-update' }
  /** The hub answered without it: removed, empty, or nothing in it for this person. */
  | { readonly status: 'nothing' }
  | { readonly status: 'ok'; readonly room: Room }

const NO_ROOMS: readonly TileLocation[] = []

/** The children of a container that sit in no room of their own go where the container is. */
function followers(
  containers: readonly TileContainer[],
  here: readonly number[],
  placed: ReadonlySet<number>,
): readonly number[] {
  return containers
    .filter(({ id }) => here.includes(id))
    .flatMap(({ childIds }) => childIds.filter((id) => !placed.has(id)))
}

/** A room with every device in it, those a container stands for included. Pure. */
export function roomOf(sections: TileSections, id: string): Room | null {
  const { locations, containers, childLocations = NO_ROOMS } = sections
  const own = locations.find((one) => one.id === id)
  const children = childLocations.find((one) => one.id === id)
  const known = own ?? children
  if (!known) return null
  const here = own?.deviceIds ?? []
  const placed = new Set(childLocations.flatMap(({ deviceIds }) => deviceIds))
  const deviceIds = [
    ...here,
    ...(children?.deviceIds ?? []),
    ...followers(containers, here, placed),
  ]
  return { id, name: known.name, icon: known.icon, deviceIds: [...new Set(deviceIds)] }
}

export interface Rooms {
  readonly readOf: (roomId: string) => RoomRead
  readonly reload: () => void
  /** What is shown could not be read again. */
  readonly stale: boolean
  /** The devices of the rooms the page shows. */
  readonly deviceIds: readonly number[]
}

export const NO_ROOMS_READ: Rooms = {
  readOf: () => ({ status: 'pending' }),
  reload: () => undefined,
  stale: false,
  deviceIds: [],
}

const NO_DEVICES: ReadonlySet<number> = new Set()

interface StructureRead {
  readonly connected: boolean
  readonly reload: () => void
}

/** Reads again what depends on which devices there are, not on how they are. */
export function useStructureRead(
  queryKey: QueryKey,
  read: LiveReadOptions['read'],
  enabled: boolean,
): StructureRead {
  const { connected, reload, reloadSoon } = useLiveRead({
    queryKey,
    read,
    devices: NO_DEVICES,
    apartMs: APART_MS,
    enabled,
  })
  const changed = (): void => {
    if (enabled) reloadSoon()
  }
  useLiveEvent(EventCategory.DeviceMetaChanged, changed)
  useLiveEvent(EventCategory.DeviceRegistered, changed)
  useLiveEvent(EventCategory.DeviceUnregistered, changed)
  useLiveEvent(EventCategory.DeviceEnabled, changed)
  useLiveEvent(EventCategory.DeviceDisabled, changed)
  return { connected, reload }
}

/** The rooms the widgets of a page are of, in one question; none when there is no such widget. */
export function useRoomsRead(callerId: string, widgets: readonly DashboardWidget[]): Rooms {
  const asked = [...new Set(widgets.flatMap((one) => roomIdOf(one) ?? []))].sort().join('\n')
  const enabled = asked !== ''
  const read = useRooms(callerId, enabled)
  const queryKey = useMemo(() => roomsKey(callerId), [callerId])
  const { connected, reload } = useStructureRead(queryKey, read, enabled)
  const { data, error } = read
  return useMemo<Rooms>(() => {
    const ids = asked === '' ? [] : asked.split('\n')
    const rooms = new Map(ids.map((id) => [id, data ? roomOf(data, id) : null] as const))
    const notRead: RoomRead = isNotOnThisHub(error)
      ? { status: 'needs-update' }
      : { status: error === null ? 'pending' : 'failed' }
    return {
      readOf: (id) => {
        if (!data) return notRead
        const room = rooms.get(id)
        return room ? { status: 'ok', room } : { status: 'nothing' }
      },
      reload,
      stale: enabled && data !== undefined && (error !== null || !connected),
      deviceIds: [...rooms.values()].flatMap((room) => room?.deviceIds ?? []),
    }
  }, [asked, enabled, data, error, connected, reload])
}
