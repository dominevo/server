/**
 * Every cap whose provider reads a `callerAddonId` in its input (the keychain's
 * owner check, device-history's `not-owner`, records' owner).
 *
 * The stamp is set ONLY by the transport (`stampCallerAddonId`, or stated by a
 * hub in-process caller). HTTP/WS mounts parse input with `.loose()`, so a
 * session could add the key itself and act as another addon — those procedures
 * strip it when `ctx.req` is present. Mesh / `$core-caps` calls have no request;
 * the transport stamp must survive to the provider.
 */
export const CALLER_STAMPED_CAPABILITIES: readonly string[] = [
  'keychain',
  'device-history',
  'records',
  // `adoptInstanceRows` lets a stamped addon state rows of its own instances only. A call without
  // a stamp is the operator, or the hub itself.
  'integrations',
  // `persistConfig` reads it as `operatorWrite` (a driver's write vs the operator's), and
  // `listAll` attributes the fleet read to it.
  'device-manager',
  // `reportAutomationRun` / `getAutomationRunState` are refused unless the stamp is
  // `core-block-<blockId>`: a block writes only its own row of the `runs` ledger.
  'core-blocks',
  // `declareOwner` / `startMigration` / `finishMigration` are refused unless the stamp IS the
  // migration's owner: an addon drives only its own catalogue.
  'migrations',
  // `record` is accepted only from the hub kernel (device-manager): the stamp is how it tells a
  // forked addon (stamped by the transport) from a hub-main caller stating its own id.
  'device-transitions',
  // `createInstance` with a `seed` is accepted only when the stamp IS the addon the instance
  // belongs to: an addon states the integration it owns, an operator session never can.
  'integration-instances',
  // `acquire` logs and lists the caller addon as the user of a route; `importRoute` is for addon callers.
  'egress-routes',
  // `open` refuses a call with no stamped addon (`caller-required`): the session is opened on
  // behalf of the addon that holds the offer, and the log names it.
  'node-streams',
  // `mintDeviceToken` / `revokeDeviceTokens`, `endGrants` and a `mint` naming a grant are refused
  // unless the stamp IS the personal devices addon: only the owner of a phone's registration may
  // issue or end its device credential and the grants of its calls.
  'live-view-link',
  // `raise` / `cancel` are keyed by the calling addon (its occurrence keys, its limits): the
  // stamp IS the sender, and a call without one is answered `caller-required`.
  'notification-send',
  // `deliver` is accepted by the owning addon only from the notification centre: the stamp IS
  // who hands an answer over, and a session cannot state it.
  'notification-answers',
  // `whoMaySee` tells what is hidden from whom: the asked addon answers only the notification
  // centre, by the stamp.
  'notification-audience',
  // `adopt` is accepted only from the notification centre, which hands its digest rules over once.
  'calendar-digest-adoption',
  // `readForOwner` answers only the notification centre, which keeps rules of one person.
  'services',
  // `listServiceMentions` answers only the services door.
  'notification-rules',
  // The automation host answers `core-blocks` alone.
  'automation-host',
]

/** Whether the transport stamped this call as `addonId`'s own. */
export function isStampedAs(input: unknown, addonId: string): boolean {
  if (typeof input !== 'object' || input === null) return false
  return Reflect.get(input, 'callerAddonId') === addonId
}

/** A copy of `input` without the caller stamp. Anything that is not a plain object passes through. */
export function withoutCallerStamp<T>(input: T): T {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return input
  if (!Object.prototype.hasOwnProperty.call(input, 'callerAddonId')) return input
  const rest = Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'callerAddonId'))
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- documented type boundary: the same object minus one key
  return rest as T
}
