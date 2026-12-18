import { EMPTY_MEDIA_COMMANDS, type MediaCommandMap, type RemoteConfig } from '@dominevo/types'
import type { IScopedLogger } from '@dominevo/types'
import { MediaRoleResolver } from '../media-roles.js'

/** A command map: the empty one with a patch on top. */
export function commandMap(patch: Partial<MediaCommandMap> = {}): MediaCommandMap {
  return { ...EMPTY_MEDIA_COMMANDS, ...patch }
}

export interface ResolverWorld {
  /** The command map the resolver reads, per device. */
  readonly commands: () => MediaCommandMap
  readonly hasNative?: boolean
  readonly nativeKeys?: readonly string[]
  readonly features?: ReadonlySet<string>
  /** Called on every read of the native keys. */
  readonly onNativeRead?: () => void
}

/** The real resolver over in-memory sources: what a spec changes is what resolves. */
export function resolverOver(world: ResolverWorld, logger: IScopedLogger): MediaRoleResolver {
  return new MediaRoleResolver({
    commands: { read: async () => world.commands() },
    hasNative: () => world.hasNative ?? false,
    nativeKeys: async () => {
      world.onNativeRead?.()
      return world.nativeKeys ?? []
    },
    features: async () => world.features ?? new Set(),
    logger,
  })
}

export const layoutConfig = (layoutTemplateId: string | null = null): RemoteConfig => ({
  layoutTemplateId,
})

/** The role-related deps of a `RemoteService` over a fixed command map. */
export function mapDeps(commands: MediaCommandMap, logger: IScopedLogger, native = false) {
  return {
    roles: resolverOver({ commands: () => commands, hasNative: native }, logger),
    perform: async () => undefined,
    reading: async () => null,
    store: { read: async () => layoutConfig(), write: async () => undefined },
  }
}
