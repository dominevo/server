/**
 * Per-camera virtual layers, persisted next to the slot bindings in the
 * addon's own per-device store (key `virtualLayers`).
 *
 * The whole list round-trips through Zod on every read and write
 * (`BaseAddon.deviceState`), so no field can be dropped by a hand-listed persist.
 */
import { type OsdVirtualLayer, OsdVirtualLayerSchema } from '@dominevo/types'
import { z } from 'zod'

/** Store key inside the addon's per-device store. */
export const OSD_VIRTUAL_LAYERS_KEY = 'virtualLayers'

export const OsdVirtualLayersSchema = z.array(OsdVirtualLayerSchema)

export const EMPTY_VIRTUAL_LAYERS: readonly OsdVirtualLayer[] = []

/** A durable handle over one device's virtual layers. */
export interface VirtualLayersHandle {
  get(): Promise<readonly OsdVirtualLayer[]>
  set(next: readonly OsdVirtualLayer[]): Promise<void>
  update(fn: (prev: readonly OsdVirtualLayer[]) => readonly OsdVirtualLayer[]): Promise<void>
}

/** Immutably upsert one layer by id, keeping the position of an existing one. */
export function withVirtualLayer(
  prev: readonly OsdVirtualLayer[],
  layer: OsdVirtualLayer,
): readonly OsdVirtualLayer[] {
  const at = prev.findIndex((l) => l.id === layer.id)
  if (at < 0) return [...prev, layer]
  return prev.map((l, i) => (i === at ? layer : l))
}

/** Immutably drop one layer by id. */
export function withoutVirtualLayer(
  prev: readonly OsdVirtualLayer[],
  id: string,
): readonly OsdVirtualLayer[] {
  return prev.filter((l) => l.id !== id)
}
