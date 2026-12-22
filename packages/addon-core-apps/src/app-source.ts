/**
 * The core apps as drawer entries (`app-source`, D1096): each one the addon's own React Native plugin,
 * run inside the viewer. Same id, order, required feature and link targets as the builtin declaration of
 * the same app, which is why the app list can hold either (`aggregateApps` keeps this one).
 */
import type { AppDeclaration } from '@dominevo/types'
import type { CoreAppSpec } from './core-apps.js'
import { bundleAssets } from './plugin-version.js'

/**
 * The declarations of the apps that are `ready` AND whose bundle is built (`versionOf` answers `null`
 * for one that is not): everything else is not declared, so a checkout, or a release, that has no real
 * screens yet shows the viewer nothing.
 */
export function buildCoreApps(
  specs: readonly CoreAppSpec[],
  versionOf: (spec: CoreAppSpec) => string | null,
): readonly AppDeclaration[] {
  const apps: AppDeclaration[] = []
  for (const spec of specs) {
    if (!spec.ready) continue
    const version = versionOf(spec)
    if (version === null) continue
    const assets = bundleAssets(spec.id)
    apps.push({
      id: spec.id,
      label: spec.label,
      icon: { kind: 'image', asset: `assets/${spec.id}-icon.svg` },
      order: spec.order,
      entry: {
        kind: 'rn-plugin',
        native: assets.native,
        web: assets.web,
        hostApi: spec.hostApi,
        version,
      },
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
