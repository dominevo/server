/**
 * What the primary camera of a rule is chosen from: the devices, the links of every camera and the
 * devices the rule hears. One read each, never one per device. A part that has not answered, or
 * failed, is said so: it is not "no device is seen by several cameras" (D315).
 */
import {
  useDeviceManagerGetLinkedDevicesBatch,
  useDeviceManagerListAll,
  useSystem,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import {
  heardCapQueries,
  type LinkedCamerasRead,
  type PrimaryCameraFleetDevice,
} from './primary-camera-model'

const HEARD_STALE_MS = 60_000

export type LinkedCamerasState =
  | { readonly status: 'pending' }
  | {
      readonly status: 'unread'
      /** The devices, when at least they were read: they name the stored choices. */
      readonly fleet: readonly PrimaryCameraFleetDevice[] | undefined
      readonly retry: () => void
    }
  | { readonly status: 'known'; readonly read: LinkedCamerasRead }

export function useLinkedCamerasRead(
  sensorKinds: readonly string[] | undefined,
): LinkedCamerasState {
  const system = useSystem()
  const fleet = useDeviceManagerListAll({ projection: 'slim' })
  const cameraIds = useMemo(
    () => (fleet.data ?? []).filter((d) => d.isCamera).map((d) => d.id),
    [fleet.data],
  )
  const links = useDeviceManagerGetLinkedDevicesBatch(
    { deviceIds: cameraIds },
    { enabled: cameraIds.length > 0 },
  )
  const caps = heardCapQueries(sensorKinds)
  const heard = useQuery({
    queryKey: ['deviceManager', 'listDeviceIdsByCaps', 'nc-primary-camera', caps],
    queryFn: async () => {
      const idsOf = async (
        queries: readonly (readonly string[])[],
      ): Promise<readonly (readonly number[])[]> =>
        Promise.all(
          queries.map((capNames) =>
            system.trpcClient.deviceManager.listDeviceIdsByCaps.query({ capNames: [...capNames] }),
          ),
        )
      const [self, other] = await Promise.all([idsOf(caps.self), idsOf(caps.other)])
      return { self: self.flat(), other: other.flat() }
    },
    staleTime: HEARD_STALE_MS,
  })

  const fleetData = fleet.data
  // No camera at all is an answer: there is nothing to ask the links of.
  const linkRows = fleetData !== undefined && cameraIds.length === 0 ? [] : links.data
  const heardData = heard.data
  const isLinkMissing =
    linkRows !== undefined && cameraIds.some((id) => !linkRows.some((row) => row.deviceId === id))

  return useMemo((): LinkedCamerasState => {
    if (
      fleetData !== undefined &&
      linkRows !== undefined &&
      heardData !== undefined &&
      !isLinkMissing
    ) {
      return {
        status: 'known',
        read: {
          fleet: fleetData,
          links: linkRows,
          heardIds: new Set([...heardData.self, ...heardData.other]),
          selfShownIds: new Set(heardData.self),
        },
      }
    }
    const isUnread = fleet.isError || links.isError || heard.isError || isLinkMissing
    if (!isUnread) return { status: 'pending' }
    return {
      status: 'unread',
      fleet: fleetData,
      retry: () => {
        void fleet.refetch()
        if (cameraIds.length > 0) void links.refetch()
        void heard.refetch()
      },
    }
  }, [fleetData, linkRows, heardData, isLinkMissing, cameraIds, fleet, links, heard])
}
