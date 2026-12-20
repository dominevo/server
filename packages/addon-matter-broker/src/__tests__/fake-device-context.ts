/**
 * The one place a spec turns a structural fake into a `DeviceContext`. The real context
 * carries the whole addon api and device-manager surface, which a Matter device never
 * touches; the fake supplies only the members the device reads. This is the documented type
 * boundary (the kernel builds the real one); specs call the factory and carry no cast.
 */
import type { DeviceContext, IDeviceRuntimeState } from '@dominevo/types'

/** The members of a `DeviceContext` the Matter devices read. */
export interface FakeDeviceContextParts {
  readonly id: number
  readonly stableId: string
  readonly deviceMeta: Record<string, unknown>
  readonly persistedConfig: Record<string, unknown>
  readonly registerNativeCap: (
    cap: {
      name: string
      runtimeState?: Parameters<IDeviceRuntimeState['installCapSchema']>[1]
    },
    provider: object,
  ) => void
  readonly bindRuntimeState: (state: IDeviceRuntimeState) => void
  readonly warnings?: Array<{ message: string; tags: unknown }>
}

export function fakeDeviceContext(parts: FakeDeviceContextParts): DeviceContext {
  const logger = {
    debug: () => {},
    info: () => {},
    warn: (message: string, ctx?: { tags?: unknown }) => {
      parts.warnings?.push({ message, tags: ctx?.tags })
    },
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  const fake = {
    id: parts.id,
    stableId: parts.stableId,
    parentDeviceId: null,
    deviceMeta: parts.deviceMeta,
    persistedConfig: parts.persistedConfig,
    initialRuntimeState: {},
    eventBus: {
      emit: () => {},
      subscribe: () => () => {},
      getRecent: () => [],
    },
    persistConfig: async () => {},
    bindRuntimeState: parts.bindRuntimeState,
    registerNativeCap: parts.registerNativeCap,
    logger,
    api: {
      deviceManager: {},
      deviceState: { getCapSlice: { query: async () => null } },
    },
  }
  // Documented type boundary: a structural fake of the kernel-built context.
  return fake as unknown as DeviceContext
}
