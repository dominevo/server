/** What the built-in tables say of a model and pictures (planning#1665). Nothing is asked here. */
import type { ManagedModelCatalogEntry } from '@dominevo/types'
import { defaultsForModel } from '../catalog/provider-catalog.js'
import { providerTypeOf } from '../catalog/provider-types.js'

/** The models a node of the house runs, as far as this needs them. */
export type PicturesCatalog = readonly Pick<ManagedModelCatalogEntry, 'id' | 'purpose'>[]

/** `null` = the tables do not know the model. */
export function tableSaysPictures(
  providerType: string,
  model: string,
  catalog: PicturesCatalog,
): boolean | null {
  const spec = providerTypeOf(providerType)
  if (spec === null) return null
  const managed = spec.kind === 'managed-local' ? catalog : []
  const entry = managed.find(({ id }) => id === model)
  if (entry !== undefined) return entry.purpose === 'vision'
  return defaultsForModel(spec, model).supportsVision ?? null
}

/** Whether servers of this type may say it themselves when they list their models. */
export function serverMaySayPictures(providerType: string): boolean {
  const spec = providerTypeOf(providerType)
  if (spec === null) return false
  return spec.kind === 'anthropic' || (spec.kind === 'openai-compatible' && !spec.cloud)
}
