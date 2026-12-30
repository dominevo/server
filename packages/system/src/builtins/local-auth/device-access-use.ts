/**
 * Who was given one device by name (planning#1462): by a grant of the person's own or by a share. When
 * a device takes the place of its part, a grant on the part gives nothing any more, and nothing moves
 * it: the whole device is more than what was given. So the people are named before the change.
 */
import { grantItemsOf, type ShareGrant, type UserScope } from '@dominevo/types'

export interface DevicePerson {
  readonly id: string
  readonly name: string
}

export interface DeviceAccessSource {
  readonly people: () => Promise<
    readonly {
      readonly id: string
      readonly username: string
      readonly displayName?: string | null
      readonly scopes: readonly UserScope[]
    }[]
  >
  /** The shares of one device. */
  readonly shares: (deviceId: number) => Promise<readonly Pick<ShareGrant, 'userId'>[]>
}

export type PeopleGivenDevice = (deviceId: number) => Promise<readonly DevicePerson[]>

export function peopleGivenDevice(source: DeviceAccessSource): PeopleGivenDevice {
  return async (deviceId) => {
    const [people, shares] = await Promise.all([source.people(), source.shares(deviceId)])
    const shared = new Set(shares.map(({ userId }) => userId))
    return people
      .filter(
        ({ id, scopes }) =>
          shared.has(id) ||
          (grantItemsOf(scopes) ?? []).some(
            (item) => item.kind === 'device' && item.deviceId === deviceId,
          ),
      )
      .map(({ id, username, displayName }) => ({ id, name: displayName || username }))
  }
}
