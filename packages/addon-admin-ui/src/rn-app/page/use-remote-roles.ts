/**
 * The keys of the remote of a player, for the tile that draws some of them: what its layout places
 * and the device answers. Read once for a device and kept for a while, never on a clock.
 */
import { useCapClient } from '@dominevo/viewer-kit'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { useHostSeen, useHubConnected } from '../../dashboards/data/host'
import { PERSON } from '../native-host'

/** A layout changes when somebody edits it: a tile looked at again after this reads it again. */
const KEPT_MS = 60_000
const DEADLINE_MS = 20_000

/** Only the roles: a newer hub may say more of a key than this version knows. */
const LayoutSchema = z.object({ buttons: z.array(z.object({ role: z.string() })) }).nullable()
const DescribedSchema = z.object({
  roles: z.array(z.object({ role: z.string(), resolution: z.string() })),
})

/** `deviceId` absent = no tile asks for it. `null`: not said yet, or it could not be read. */
export function useRemoteRoles(deviceId: number | undefined): ReadonlySet<string> | null {
  const client = useCapClient()
  const seen = useHostSeen()
  const connected = useHubConnected()
  const read = useQuery({
    queryKey: ['dashboards', PERSON, 'remote-roles', deviceId],
    enabled: deviceId !== undefined && seen && connected,
    staleTime: KEPT_MS,
    queryFn: async (): Promise<readonly string[]> => {
      const options = { deadlineMs: DEADLINE_MS }
      const [layout, described] = await Promise.all([
        client.query('remote', 'getLayout', { deviceId }, options),
        client.query('mediaPlayerCommands', 'describe', { deviceId }, options),
      ])
      const placed = LayoutSchema.parse(layout)
      if (placed === null) return []
      const answered = new Set(
        DescribedSchema.parse(described)
          .roles.filter(({ resolution }) => resolution !== 'absent')
          .map(({ role }) => role),
      )
      return placed.buttons.map(({ role }) => role).filter((role) => answered.has(role))
    },
  })
  return deviceId === undefined || read.data === undefined ? null : new Set(read.data)
}
