/**
 * Who is of the house, as far as who is asking may see: the phones the hub knows, each of the person
 * it belongs to; and where there is none, the devices that say whether somebody is there. A widget
 * that names some devices is of those alone.
 */
import { type DeviceInfo, DeviceRole, DeviceType, type Place } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { useTrpcClient } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { textSetting } from '../widgets/widget-props'
import { NOT_READY_RETRY } from './read-errors'
import { STRUCTURE_READ_MS, useStructureRead } from './rooms'

export type PresenceDevice = Pick<DeviceInfo, 'id' | 'type' | 'role' | 'disabled' | 'ownerUserId'>

export interface Person {
  readonly key: string
  /** More than one when several phones are theirs. */
  readonly deviceIds: readonly number[]
  /** The one that says since when; a phone does not. */
  readonly saysSince: number | null
}

const isPeopleWidget = ({ source, widgetId }: DashboardWidget): boolean =>
  source === 'core' && widgetId === 'people'

export const isPhone = ({ type, role }: Pick<PresenceDevice, 'type' | 'role'>): boolean =>
  type === DeviceType.PersonalDevice && role === DeviceRole.PersonalPhone
export const saysPresence = (device: Pick<PresenceDevice, 'type' | 'role'>): boolean =>
  device.type === DeviceType.Presence || isPhone(device)

/** The people a widget is of. Pure. */
export function peopleOf(
  devices: readonly PresenceDevice[],
  chosen: readonly number[],
): readonly Person[] {
  const usable = devices.filter((one) => saysPresence(one) && !one.disabled)
  const phones = usable.filter(isPhone)
  const mine =
    chosen.length > 0
      ? usable.filter(({ id }) => chosen.includes(id))
      : phones.length > 0
        ? phones
        : usable
  const keyOf = (one: PresenceDevice): string =>
    isPhone(one) && one.ownerUserId !== undefined ? `user ${one.ownerUserId}` : `device ${one.id}`
  return [...new Set(mine.map(keyOf))].map((key) => {
    const own = mine.filter((one) => keyOf(one) === key)
    const [only] = own
    return {
      key,
      deviceIds: own.map(({ id }) => id),
      saysSince: only?.type === DeviceType.Presence ? only.id : null,
    }
  })
}

export type PeopleRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  | {
      readonly status: 'ok'
      readonly people: readonly Person[]
      /** The place chosen as the home, when one was chosen and it is still there. */
      readonly homePlace: string | null
    }

export interface People {
  readonly readOf: (widget: DashboardWidget) => PeopleRead
  readonly reload: () => void
  readonly stale: boolean
  readonly deviceIds: readonly number[]
}

export const NO_PEOPLE_READ: People = {
  readOf: () => ({ status: 'pending' }),
  reload: () => undefined,
  stale: false,
  deviceIds: [],
}

export interface PlacesRead {
  readonly data: readonly Place[] | undefined
  readonly isError: boolean
  readonly refetch: () => Promise<unknown>
}

export function usePlaces(callerId: string, enabled = true): PlacesRead {
  const client = useTrpcClient()
  return useQuery({
    queryKey: ['dashboards', callerId, 'places'],
    queryFn: () => client.places.list.query({}),
    enabled,
    networkMode: 'always',
    refetchInterval: STRUCTURE_READ_MS,
    refetchOnWindowFocus: 'always',
    ...NOT_READY_RETRY,
  })
}

export const homePlaceIdOf = (widget: DashboardWidget): string | undefined =>
  textSetting(widget, 'homePlaceId')

/** The people the widgets of a page are of; nothing is asked when there is no such widget. */
export function usePeopleRead(callerId: string, widgets: readonly DashboardWidget[]): People {
  const client = useTrpcClient()
  const mine = widgets.filter(isPeopleWidget)
  const enabled = mine.length > 0
  const queryKey = useMemo(() => ['dashboards', callerId, 'household'], [callerId])
  const read = useQuery({
    queryKey,
    queryFn: async (): Promise<readonly PresenceDevice[]> => {
      const all = await client.deviceManager.listAll.query({ projection: 'slim' })
      return all.filter(saysPresence).map(({ id, type, role, disabled, ownerUserId }) => ({
        id,
        type,
        role,
        disabled,
        ownerUserId,
      }))
    },
    enabled,
    networkMode: 'always',
    refetchInterval: STRUCTURE_READ_MS,
    refetchOnWindowFocus: 'always',
    ...NOT_READY_RETRY,
  })
  const places = usePlaces(
    callerId,
    mine.some((one) => homePlaceIdOf(one) !== undefined),
  )
  const { connected, reload: reloadDevices } = useStructureRead(queryKey, read, enabled)
  const { data, error } = read
  // One line for each widget: the devices it names, or none.
  const chosenKey = mine.map(({ devices }) => devices.join(',')).join('\n')
  return useMemo<People>(() => {
    const chosen = chosenKey
      .split('\n')
      .map((ids) => (ids === '' ? [] : ids.split(',').map(Number)))
    const { data: known, isError: placesFailed, refetch } = places
    return {
      readOf: (widget) => {
        if (!data) return { status: error === null ? 'pending' : 'failed' }
        const people = peopleOf(data, widget.devices)
        const homeId = homePlaceIdOf(widget)
        if (homeId === undefined) return { status: 'ok', people, homePlace: null }
        if (!known) return { status: placesFailed ? 'failed' : 'pending' }
        const homePlace = known.find(({ id }) => id === homeId)?.name ?? null
        return { status: 'ok', people, homePlace }
      },
      reload: () => {
        reloadDevices()
        if (placesFailed) void refetch()
      },
      stale: enabled && data !== undefined && (error !== null || !connected),
      deviceIds:
        enabled && data
          ? chosen.flatMap((ids) => peopleOf(data, ids).flatMap(({ deviceIds }) => deviceIds))
          : [],
    }
  }, [chosenKey, data, error, places, enabled, connected, reloadDevices])
}
