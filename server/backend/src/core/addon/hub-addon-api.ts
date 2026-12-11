/**
 * The `ctx.api` of an in-process hub addon.
 *
 * Identity is the whole point: a caller-stamped capability (`device-history`,
 * keychain, records) learns WHO is calling only from the `callerAddonId` its
 * `localProviderLink` stamps, so each addon needs its own client — a shared one
 * cannot say whose call it is.
 */

import { createTRPCClient, type TRPCLink } from '@trpc/client'
import type { AnyRouter } from '@trpc/server'
import type { AddonApi } from '@dominevo/types'
import {
  callerRequiredLink,
  commandObserverLink,
  getCommandFollowUpRegistry,
  getCommandObserverRegistry,
  localProviderLink,
  type CallerRequiredLogger,
  type CommandObserver,
  type LocalProviderResolver,
} from '@dominevo/server/system'

type CapUsageObserverOptions = NonNullable<Parameters<typeof localProviderLink>[1]>

export interface HubAddonApiOptions {
  readonly resolver: LocalProviderResolver
  readonly callerAddonId: string
  /** Where a refused caller-required call is logged, tagged with the addon (planning#1148). */
  readonly logger?: CallerRequiredLogger
  /** Links after `localProviderLink` (device-scoped resolver, broker transport). */
  readonly links: ReadonlyArray<TRPCLink<AnyRouter>>
  /**
   * Told of this addon's device commands (D1022); defaults to the process-wide
   * registry the hub mirror listens on. An in-process addon reaches a device cap
   * without crossing the UDS parent or the tRPC mount, so this client is the
   * only seam that knows both the command and who sent it.
   */
  readonly commandSink?: CommandObserver
}

/** The registry reads the hub's in-process resolver needs. */
export interface HubProviderRegistry {
  getSingleton(capName: string): unknown
  getAllProviders(capName: string): readonly unknown[]
  getProviderByAddonId(capName: string, addonId: string): unknown
}

/**
 * The local-first resolver of every hub-process `ctx.api`. `getByAddonId` honours the
 * `{ addonId }` pin of a collection cap: without it a pinned call was answered by the
 * first provider for EVERY addon (`device-removal-hook.listDeviceData`, planning#939).
 */
export function hubProviderResolver(reg: HubProviderRegistry): LocalProviderResolver {
  return {
    getByName: (capName) => reg.getSingleton(capName) ?? reg.getAllProviders(capName)[0] ?? null,
    getByAddonId: (capName, addonId) => reg.getProviderByAddonId(capName, addonId) ?? null,
  }
}

/**
 * The hub's `ctx.api` over its capability registry: ONE construction for the per-addon
 * client and the anonymous one, so both resolve through {@link hubProviderResolver}.
 */
export function createHubApi(options: {
  readonly registry: HubProviderRegistry
  readonly callerAddonId: string | undefined
  readonly logger?: CallerRequiredLogger
  readonly links: ReadonlyArray<TRPCLink<AnyRouter>>
}): AddonApi {
  const resolver = hubProviderResolver(options.registry)
  if (options.callerAddonId !== undefined) {
    return createHubAddonApi({
      resolver,
      callerAddonId: options.callerAddonId,
      links: options.links,
      ...(options.logger !== undefined ? { logger: options.logger } : {}),
    })
  }
  // The hub's own anonymous client (REPL, boot reads) holds no session either: it is guarded
  // the same way, named `hub` (planning#1148).
  const guardLogger = options.logger
  const client: unknown = createTRPCClient({
    links: [
      ...(guardLogger === undefined
        ? []
        : [callerRequiredLink({ addonId: 'hub', logger: () => guardLogger })]),
      localProviderLink(resolver),
      ...options.links,
    ],
  })
  return client as AddonApi
}

export function createHubAddonApi(options: HubAddonApiOptions): AddonApi {
  // The observer options carry the stamp only. Cap usage stays recorded on the
  // callee side (`LocalChildRegistry`), so in-process calls are not counted
  // here and the hub's usage graph keeps its meaning.
  const observerOpts: CapUsageObserverOptions = {
    callerAddonId: options.callerAddonId,
    providerAddonIdForCap: (): string | null => null,
    observer: (): void => undefined,
  }
  const guardLogger = options.logger
  const client: unknown = createTRPCClient({
    links: [
      // First: an addon holds no session, so a `caller: 'required'` method is refused by name
      // before the co-located provider runs (planning#1148).
      ...(guardLogger === undefined
        ? []
        : [
            callerRequiredLink({
              addonId: options.callerAddonId,
              logger: () => guardLogger,
            }),
          ]),
      commandObserverLink({
        callerAddonId: options.callerAddonId,
        sink: options.commandSink ?? ((obs) => getCommandObserverRegistry().observe(obs)),
        followUp: (target, outcome) => getCommandFollowUpRegistry().run(target, outcome),
      }),
      localProviderLink(options.resolver, observerOpts),
      ...options.links,
    ],
  })
  return client as AddonApi
}
