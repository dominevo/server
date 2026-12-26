/**
 * The Moleculer service of an addon that runs in the hub process.
 *
 * Its actions are open to every certified node: an agent can call
 * `local-auth.user-management.createUser` by name and never pass `$hub-cap-fwd`. So the same
 * refusal the forward asks ({@link remoteForwardRefusal}) is asked here, before every action, for a
 * call that did not start on this node (planning#1625). Calls the hub makes to itself pass.
 */
import { type CapabilityRegistry, createAddonService } from '@dominevo/server/system'
import type { AddonDeclaration, IDominevoAddon } from '@dominevo/types'
import type { Context, ServiceSchema } from 'moleculer'
import {
  remoteAddonDoorRefusal,
  remoteForwardRefusal,
  remoteUnstampedRefusal,
} from '../../api/trpc/core-cap-bridge.js'

/** Throws for another node's call that this hub refuses. The action is `<service>.<cap>.<method>`. */
function refuseOtherNodes(ctx: Context, serviceName: string): void {
  if (ctx.nodeID === ctx.broker.nodeID) return
  // `<cap>.<method>`, or `settings.<method>` / `custom.<action>`, which name no capability.
  const action = (ctx.action?.name ?? '').slice(serviceName.length + 1)
  const dot = action.indexOf('.')
  const sender = typeof ctx.nodeID === 'string' ? ctx.nodeID : null
  const capName = action.slice(0, dot)
  const method = action.slice(dot + 1)
  const args: unknown = ctx.params
  // The mesh gate has taken any stamp out of these params: a call this way is never stamped.
  const refusal =
    remoteAddonDoorRefusal(serviceName, action, sender) ??
    remoteForwardRefusal(capName, method, sender, { capName, method, args }) ??
    remoteUnstampedRefusal(capName, method, sender)
  if (refusal !== null) throw refusal
}

export function hubAddonService(
  addon: IDominevoAddon,
  declaration: AddonDeclaration,
  registry: Pick<CapabilityRegistry, 'getDefinition'>,
  providers: ReadonlyMap<string, unknown>,
): ServiceSchema {
  const schema = createAddonService(addon, declaration, {
    methodResolver: (capName) => Object.keys(registry.getDefinition(capName)?.methods ?? {}),
    providers,
  })
  return {
    ...schema,
    hooks: { before: { '*': (ctx: Context) => refuseOtherNodes(ctx, schema.name) } },
  }
}
