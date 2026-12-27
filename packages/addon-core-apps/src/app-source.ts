/**
 * The core apps as drawer entries (`app-source`, D1096): each one the addon's own React Native plugin,
 * run inside the viewer. Same id, order, required feature and link targets as the builtin declaration of
 * the same app, which is why the app list can hold either (`aggregateApps` keeps this one).
 */
import type { AppDeclaration, AppPluginEntry } from '@dominevo/types'
import type { CoreAppSpec } from './core-apps.js'

/**
 * The declarations of the apps that are `ready` AND with a build in the package (`entryOf`
 * answers `null` for one without): everything else is not declared, so a checkout, or a release, that has no real
 * screens yet shows the viewer nothing.
 */
export function buildCoreApps(
  specs: readonly CoreAppSpec[],
  entryOf: (spec: CoreAppSpec) => AppPluginEntry | null,
): readonly AppDeclaration[] {
  const apps: AppDeclaration[] = []
  for (const spec of specs) {
    if (!spec.ready) continue
    const entry = entryOf(spec)
    if (entry === null) continue
    apps.push({
      id: spec.id,
      label: spec.label,
      icon: { kind: 'image', asset: `assets/${spec.id}-icon.svg` },
      order: spec.order,
      entry,
      reach: { kind: 'hub' },
      adminOnly: false,
      ...(spec.requiresFeature !== undefined ? { requiresFeature: spec.requiresFeature } : {}),
      ...(spec.acceptsTargets !== undefined ? { acceptsTargets: spec.acceptsTargets } : {}),
      nav: [],
      takesSharedSearch: false,
      settings: null,
    })
  }
  return apps
}
