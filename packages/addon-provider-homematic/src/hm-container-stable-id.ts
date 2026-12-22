/**
 * The stable-id shapes of Homematic rows (`generateStableId` in the addon):
 *
 *   gateway           hm:<integration>:gateway
 *   standalone entity hm:<integration>:entity:<address>#<key>
 *   container         hm:<integration>:<address>
 *   accessory child   hm:<integration>:<address>-<key>   (key: act-<ch> / sensor-<ch> / events / update / maint-*)
 *
 * A container folded into its only actuator is stored with the actuator's type (a cover, a
 * switch, ...), so the restore cannot tell it from the type: the shape of the id does. A device
 * address may itself contain a dash (`HmIP-RCV-1`), so a child is recognised by its key suffix,
 * never by "has a dash".
 */
const CONTAINER_ID = /^hm:[^:]+:([^:]+)$/
const CHILD_KEY_SUFFIX = /-(?:events|update|maint-[^:]+|act-.+|sensor-.+)$/

export function isHmContainerStableId(stableId: string): boolean {
  const match = CONTAINER_ID.exec(stableId)
  const address = match?.[1]
  if (address === undefined || address === 'gateway') return false
  return !CHILD_KEY_SUFFIX.test(address)
}
