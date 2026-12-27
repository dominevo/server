/**
 * The hub-core paths `$hub-cap-fwd` does not carry for another node (planning#1559): what acts on
 * the installation, and what reads the log store beside `logs`. The person who does it is signed in
 * at the hub, and no addon that may run on an agent calls one. `agent-trust.spec.ts` picks them out
 * of the router and scans the sources for a caller, so a new method and a new caller are both seen
 * there.
 *
 * Three have a caller that may run on an agent, and a condition of their own:
 *  - `addons.updatePackage`, `serverManagement.applyServerUpdate`: the update buttons of a
 *    notification. They are carried for that addon only, and with what a button sends
 *    ({@link isNotificationUpdate});
 *  - `addons.restartAddon`: an addon restarts itself after a setting that needs it. It is carried
 *    for that addon only ({@link OWN_ADDON_RESTART_PATH}).
 */
export const FORWARD_REFUSED_PATHS: ReadonlySet<string> = new Set<string>([
  'addons.installPackage',
  'addons.uninstallPackage',
  'addons.reloadPackages',
  'addons.rollbackPackage',
  'addons.restartServer',
  'addons.retryLoad',
  'addons.startJob',
  'addons.cancelJob',
  'nodes.deployAddon',
  'nodes.undeployAddon',
  'nodes.restartAddon',
  'nodes.restartProcess',
  'nodes.restartNode',
  'nodes.shutdownNode',
  'serverManagement.installDesktopUpdate',
  'serverManagement.rollbackServerUpdate',
  'serverManagement.restartServer',
  'clusterUpdate.startClusterUpdate',
  'addons.getLogs',
  'system.readLogs',
])

/** The one restart carried for another node, and only when an addon of that node asks for itself. */
export const OWN_ADDON_RESTART_PATH = 'addons.restartAddon'

/** `data.reason` of a refused {@link FORWARD_REFUSED_PATHS} call, and of the denied namespaces. */
export const OPERATOR_METHOD_REASON = 'operator-method-is-hub-only'

/** The addon whose notifications have the update buttons. */
export const NOTIFICATION_UPDATE_ADDON = 'pipeline-analytics'

/** The updates carried for a button of a notification, each with the fields a button sends. */
const NOTIFICATION_UPDATE_FIELDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['addons.updatePackage', ['name', 'nodeId']],
  ['serverManagement.applyServerUpdate', ['nodeId']],
])

/** `data.reason` of the refusal of a capability only its door on the hub asks. */
export const DOOR_ONLY_REASON = 'door-only-capability'

/** `data.reason` of an update that is not the one of a notification's button. */
export const NOT_A_NOTIFICATION_UPDATE_REASON = 'not-a-notification-update'

/** Is `path` one of the updates another node may ask for from a notification only? */
export function isNotificationUpdatePath(path: string): boolean {
  return NOTIFICATION_UPDATE_FIELDS.has(path)
}

/**
 * Does `args` say no more than a button does: what to update, and where? A field added to the method
 * later is refused until it is named here.
 */
export function isNotificationUpdate(path: string, args: unknown): boolean {
  if (args === undefined || args === null) return true
  if (typeof args !== 'object') return false
  const fields = NOTIFICATION_UPDATE_FIELDS.get(path) ?? []
  return Object.entries(args).every(([name, value]) => value === undefined || fields.includes(name))
}

/** `data.reason` of a restart asked for another addon, for another node, or by nobody. */
export const NOT_ITS_OWN_ADDON_REASON = 'not-its-own-addon'

/** Is `args` a restart of an addon `speaksFor` accepts, on the node that asks? */
export function isOwnAddonRestart(
  args: unknown,
  senderNodeId: string,
  speaksFor: (addonId: string) => boolean,
): boolean {
  if (args === null || typeof args !== 'object') return false
  const addonId: unknown = Reflect.get(args, 'addonId')
  const nodeId: unknown = Reflect.get(args, 'nodeId')
  if (typeof addonId !== 'string') return false
  return (nodeId === undefined || nodeId === senderNodeId) && speaksFor(addonId)
}
