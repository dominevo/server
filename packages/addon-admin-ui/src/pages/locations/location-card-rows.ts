/**
 * The rows of a room card's `DeviceTable`: its members, each followed by the
 * accessories it carries.
 *
 * The table's tree groups an accessory under its member (the accessory's
 * `parentDeviceId` is the group key) and draws it only while the operator
 * opened that member; a search narrows the members and never opens one
 * (`LocationCard.collapse.spec`). `devices` is the fleet the accessories are
 * read from, not `members`: an accessory is never a member row itself (see
 * `topLevelAtLocation`).
 */
import { linkedChildren, type SiteDevice } from './site-locations'

export function locationCardRows(
  members: readonly SiteDevice[],
  devices: readonly SiteDevice[],
): readonly SiteDevice[] {
  const memberIds = new Set(members.map((member) => member.id))
  return members.flatMap((member): readonly SiteDevice[] => [
    member,
    ...linkedChildren(devices, member.id).filter((child) => !memberIds.has(child.id)),
  ])
}
