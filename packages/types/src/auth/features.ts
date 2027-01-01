/**
 * Features and app roots (planning#921): what a person may use, declared by
 * addons and resolved by ONE pure function.
 *
 * Precedence: user override > role override > addon default. Then every
 * `feature` whose app root is not effective is dropped (the root gate).
 * A person whose items hold `only-granted-features` gets the user overrides
 * alone: what the role or an addon offers viewers does not reach them, so an
 * app or a function that appears later stays off until it is granted by name.
 * An admin holds every catalog id; nothing is revocable.
 *
 * Pure: no I/O.
 */
import { z } from 'zod'
import { AppLabelSchema } from '../capabilities/app-source.cap.js'
import { grantsOnlyGrantedFeatures, type UserAccess } from './user-access.js'

export const FeatureRoleSchema = z.enum(['admin', 'viewer'])
export type FeatureRole = z.infer<typeof FeatureRoleSchema>

export const FeatureDeclarationSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/),
  app: z.string().min(1),
  label: AppLabelSchema,
  description: AppLabelSchema.optional(),
  defaultRoles: z.array(FeatureRoleSchema),
})
export type FeatureDeclaration = z.infer<typeof FeatureDeclarationSchema>

/** The permission id of an app's root: the gate over every feature of that app. */
export function appRootId(appId: string): string {
  return `app:${appId}`
}

/** What every catalog entry carries beyond its declaration. */
const CatalogEntryBase = FeatureDeclarationSchema.omit({ id: true }).extend({
  addonId: z.string(),
})

/**
 * One catalog row: a declared `feature` (dotted id) or an `app-root` (`app:<appId>`,
 * which has no dot). The two id shapes never overlap, so the kind decides the id.
 */
export const FeatureCatalogEntrySchema = z.discriminatedUnion('kind', [
  CatalogEntryBase.extend({
    kind: z.literal('feature'),
    id: FeatureDeclarationSchema.shape.id,
  }),
  CatalogEntryBase.extend({
    kind: z.literal('app-root'),
    id: z.string().regex(/^app:.+/),
  }),
])
export type FeatureCatalogEntry = z.infer<typeof FeatureCatalogEntrySchema>
export type FeatureCatalog = readonly FeatureCatalogEntry[]

export const FeatureOverrideEffectSchema = z.enum(['grant', 'revoke'])
export type FeatureOverrideEffect = z.infer<typeof FeatureOverrideEffectSchema>

/** Overrides for the viewer role; key = feature id. */
export const RoleOverridesSchema = z.record(z.string(), FeatureOverrideEffectSchema)
export type RoleOverrides = z.infer<typeof RoleOverridesSchema>

export interface ResolveEffectiveFeaturesInput {
  readonly catalog: FeatureCatalog
  readonly roleOverrides: RoleOverrides
  readonly access: UserAccess
}

/** The set of feature ids (app roots included) a person holds. */
export function resolveEffectiveFeatures(
  input: ResolveEffectiveFeaturesInput,
): ReadonlySet<string> {
  const { catalog, roleOverrides, access } = input
  if (access.kind === 'admin') return new Set(catalog.map((entry) => entry.id))

  const userEffects = new Map<string, FeatureOverrideEffect>()
  for (const item of access.items) {
    if (item.kind === 'feature') userEffects.set(item.featureId, item.effect)
  }

  const onlyGranted = grantsOnlyGrantedFeatures(access.items)

  const held = new Set<string>()
  for (const entry of catalog) {
    const own = userEffects.get(entry.id)
    const effect = onlyGranted ? (own ?? 'revoke') : (own ?? roleOverrides[entry.id])
    const holds = effect !== undefined ? effect === 'grant' : entry.defaultRoles.includes('viewer')
    if (holds) held.add(entry.id)
  }
  for (const entry of catalog) {
    if (entry.kind === 'feature' && !held.has(appRootId(entry.app))) held.delete(entry.id)
  }
  return held
}

export function holdsFeature(effective: ReadonlySet<string>, featureId: string): boolean {
  return effective.has(featureId)
}
