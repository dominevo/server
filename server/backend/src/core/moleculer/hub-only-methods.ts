/**
 * The `user-management` methods no other node may call (planning#1625): a password check, a TOTP
 * step, an account-link code or refresh. The capability marks them `internal`, which takes them off
 * the router; this module reads the same flag for the mesh, so there is no second list to keep.
 *
 * A paired agent has two ways to a hub capability, and both ask here:
 *  - `$hub-cap-fwd`, whose `refuseCall` answers through `remoteForwardRefusal`;
 *  - the service each in-process addon publishes ({@link hubAddonService}), which the agent can
 *    call by action name without passing the forward at all.
 *
 * Scoped to `user-management`: other capabilities have `internal` methods that agents do call.
 */
import { type CapabilityRegistry, createAddonService } from '@dominevo/server/system'
import {
  type AddonDeclaration,
  type IDominevoAddon,
  userManagementCapability,
} from '@dominevo/types'
import type { ServiceSchema } from 'moleculer'
import { capNameToNamespace } from '../../api/trpc/server-provided-caps.js'

const USER_MANAGEMENT = capNameToNamespace(userManagementCapability.name)

const HUB_ONLY_METHODS: ReadonlySet<string> = new Set(
  Object.entries(userManagementCapability.methods)
    .filter(([, method]) => 'internal' in method && method.internal === true)
    .map(([name]) => name),
)

/** True for a method that only the hub's own processes may call, whichever form the cap name has. */
export function isHubOnlyMethod(capName: string, method: string): boolean {
  return capNameToNamespace(capName) === USER_MANAGEMENT && HUB_ONLY_METHODS.has(method)
}

/**
 * The Moleculer service of an addon that runs in the hub process. Its actions are open to every
 * certified node, so a hub-only method is never published. The hub itself does not need the
 * action: it calls the provider directly.
 */
export function hubAddonService(
  addon: IDominevoAddon,
  declaration: AddonDeclaration,
  registry: Pick<CapabilityRegistry, 'getDefinition'>,
  providers: ReadonlyMap<string, unknown>,
): ServiceSchema {
  return createAddonService(addon, declaration, {
    methodResolver: (capName) =>
      Object.keys(registry.getDefinition(capName)?.methods ?? {}).filter(
        (method) => !isHubOnlyMethod(capName, method),
      ),
    providers,
  })
}
