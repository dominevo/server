/**
 * Who is of the house, as far as who is asking may see: the phones the hub knows, each of the person
 * it belongs to; and where there is none, the devices that say whether somebody is there. A widget
 * that names some devices is of those alone.
 */
import { type DeviceInfo, DeviceRole, DeviceType, type Place } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { textSetting } from '../widgets/widget-props'
import { homeWords, isNamed } from './home-words'
import { useDashboardHost, useHostSeen } from './host'
import { NOT_READY_RETRY } from './read-errors'
import { STRUCTURE_READ_MS, useStructureRead } from './rooms'

export interface PresenceDevice
  extends Pick<DeviceInfo, 'id' | 'type' | 'role' | 'disabled' | 'ownerUserId'> {
  /** Hidden by the operator: in no list of the house. */
  readonly hidden: boolean
}

export interface Person {
  readonly key: string
  /** More than one when several phones are theirs. */
  readonly deviceIds: readonly number[]
  /** The one that says since when; a phone does not. */
  readonly saysSince: number | null
  /** By phone: it says only whether it is in one of the places somebody drew. */
  readonly byPhone: boolean
}

/** Which place is the home. */
export interface HomePlace {
  /** What it is called; none when the place chosen is no longer there. */
  readonly names: readonly string[]
  /** It is one of the places of the hub: who is in none of them is not at home. */
  readonly isKnown: boolean
}

const isPeopleWidget = ({ source, widgetId }: DashboardWidget): boolean =>
  source === 'core' && widgetId === 'people'

export const isPhone = ({ type, role }: Pick<PresenceDevice, 'type' | 'role'>): boolean =>
  type === DeviceType.PersonalDevice && role === DeviceRole.PersonalPhone
export const saysPresence = (device: Pick<PresenceDevice, 'type' | 'role'>): boolean =>
  device.type === DeviceType.Presence || isPhone(device)

/**
 * The people a widget is of. A hidden device is of nobody until it is chosen by name: then it is
 * shown, as in every widget that names its device. Pure.
 */
export function peopleOf(
  devices: readonly PresenceDevice[],
  chosen: readonly number[],
): readonly Person[] {
  const usable = devices.filter((one) => saysPresence(one) && !one.disabled)
  const listed = usable.filter(({ hidden }) => !hidden)
  const phones = listed.filter(isPhone)
  const mine =
    chosen.length > 0
      ? usable.filter(({ id }) => chosen.includes(id))
      : phones.length > 0
        ? phones
        : listed
  const keyOf = (one: PresenceDevice): string =>
    isPhone(one) && one.ownerUserId !== undefined ? `user ${one.ownerUserId}` : `device ${one.id}`
  return [...new Set(mine.map(keyOf))].map((key) => {
    const own = mine.filter((one) => keyOf(one) === key)
    const [only] = own
    return {
      key,
      deviceIds: own.map(({ id }) => id),
      saysSince: only?.type === DeviceType.Presence ? only.id : null,
      byPhone: only !== undefined && isPhone(only),
    }
  })
}

export type PeopleRead =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  | {
      readonly status: 'ok'
      readonly people: readonly Person[]
      readonly home: HomePlace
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
  const client = useDashboardHost().useHub()
  const seen = useHostSeen()
  return useQuery({
    queryKey: ['dashboards', callerId, 'places'],
    queryFn: () => client.places.list.query({}),
    enabled,
    networkMode: 'always',
    refetchInterval: seen ? STRUCTURE_READ_MS : false,
    refetchOnWindowFocus: 'always',
    ...NOT_READY_RETRY,
  })
}

export const homePlaceIdOf = (widget: DashboardWidget): string | undefined =>
  textSetting(widget, 'homePlaceId')

/** The place chosen, and no other in its stead when it is gone; without a choice the one so called. */
export function homePlaceOf(
  places: readonly Place[],
  chosenId: string | undefined,
  words: readonly string[],
): HomePlace {
  if (chosenId === undefined) {
    return { names: words, isKnown: places.some(({ name }) => isNamed(name, words)) }
  }
  const chosen = places.find(({ id }) => id === chosenId)
  return chosen ? { names: [chosen.name], isKnown: true } : { names: [], isKnown: false }
}

/** The people the widgets of a page are of; nothing is asked when there is no such widget. */
export function usePeopleRead(callerId: string, widgets: readonly DashboardWidget[]): People {
  const { useHub, words: texts } = useDashboardHost()
  const client = useHub()
  const seen = useHostSeen()
  const mine = widgets.filter(isPeopleWidget)
  const enabled = mine.length > 0
  const queryKey = useMemo(() => ['dashboards', callerId, 'household'], [callerId])
  const read = useQuery({
    queryKey,
    queryFn: async (): Promise<readonly PresenceDevice[]> => {
      const all = await client.deviceManager.listAll.query({ projection: 'slim' })
      return all.filter(saysPresence).map(({ id, type, role, disabled, ownerUserId, display }) => ({
        id,
        type,
        role,
        disabled,
        ownerUserId,
        hidden: display?.hidden === true,
      }))
    },
    enabled,
    networkMode: 'always',
    refetchInterval: seen ? STRUCTURE_READ_MS : false,
    refetchOnWindowFocus: 'always',
    ...NOT_READY_RETRY,
  })
  // Each part on its own: the whole answer is a new object on every render.
  const {
    data: places,
    isError: placesFailed,
    refetch: refetchPlaces,
  } = usePlaces(callerId, enabled)
  const { connected, reload: reloadDevices } = useStructureRead(queryKey, read, enabled)
  const { data, error } = read
  // One line for each widget: the devices it names, or none.
  const chosenKey = mine.map(({ devices }) => devices.join(',')).join('\n')
  return useMemo<People>(() => {
    const chosen = chosenKey
      .split('\n')
      .map((ids) => (ids === '' ? [] : ids.split(',').map(Number)))
    const words = homeWords(texts.homeWords)
    return {
      readOf: (widget) => {
        if (!data) return { status: error === null ? 'pending' : 'failed' }
        const people = peopleOf(data, widget.devices)
        const chosenId = homePlaceIdOf(widget)
        if (places) return { status: 'ok', people, home: homePlaceOf(places, chosenId, words) }
        // Without the places a tracker still says who is at home; a phone does not.
        const needsPlaces = chosenId !== undefined || people.some(({ byPhone }) => byPhone)
        if (needsPlaces && !placesFailed) return { status: 'pending' }
        if (chosenId !== undefined) return { status: 'failed' }
        return { status: 'ok', people, home: { names: words, isKnown: false } }
      },
      reload: () => {
        reloadDevices()
        if (placesFailed) void refetchPlaces()
      },
      stale: enabled && data !== undefined && (error !== null || !connected),
      deviceIds:
        enabled && data
          ? chosen.flatMap((ids) => peopleOf(data, ids).flatMap(({ deviceIds }) => deviceIds))
          : [],
    }
  }, [
    chosenKey,
    data,
    error,
    places,
    placesFailed,
    refetchPlaces,
    texts,
    enabled,
    connected,
    reloadDevices,
  ])
}
