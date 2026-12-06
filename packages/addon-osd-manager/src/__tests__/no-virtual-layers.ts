import type { VirtualLayersHandle } from '../virtual-layers-store.js'

/** The `virtualLayers` dep of a spec that is not about virtual layers: every camera has none. */
export function noVirtualLayers(): VirtualLayersHandle {
  return {
    get: async () => [],
    set: async () => undefined,
    update: async () => undefined,
  }
}
