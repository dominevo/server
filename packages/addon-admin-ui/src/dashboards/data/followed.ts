/**
 * What some widgets of a page are about without naming a device: the rooms of the house and who is
 * of it. The devices they lead to are read with the others of the page, so nothing is asked twice
 * and what changes shows by itself. They are never stored in the dashboard: sharing it gives nobody
 * a device.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { createContext, useContext, useMemo } from 'react'
import { NO_PEOPLE_READ, type People, usePeopleRead } from './people'
import { NO_ROOMS_READ, type Rooms, useRoomsRead } from './rooms'

export interface Followed {
  readonly rooms: Rooms
  readonly people: People
  readonly deviceIds: readonly number[]
  /** Something shown could not be read again. */
  readonly stale: boolean
  readonly reload: () => void
}

const NONE: Followed = {
  rooms: NO_ROOMS_READ,
  people: NO_PEOPLE_READ,
  deviceIds: [],
  stale: false,
  reload: () => undefined,
}

export const FollowedContext = createContext<Followed>(NONE)
export const useFollowed = (): Followed => useContext(FollowedContext)

export function useFollowedRead(callerId: string, widgets: readonly DashboardWidget[]): Followed {
  const rooms = useRoomsRead(callerId, widgets)
  const people = usePeopleRead(callerId, widgets)
  return useMemo<Followed>(
    () => ({
      rooms,
      people,
      deviceIds: [...rooms.deviceIds, ...people.deviceIds],
      stale: rooms.stale || people.stale,
      reload: () => {
        if (rooms.stale) rooms.reload()
        if (people.stale) people.reload()
      },
    }),
    [rooms, people],
  )
}
