/**
 * The hero answers a fixture serves are the WIRE the hub sends: every text a
 * `{ en, it }` pair. The builders return drafts (texts are catalog phrases), so a
 * fixture builds through these helpers, which resolve with the shipped catalogs
 * the way the hub does. A helper starting with `_` is not an area.
 */
import {
  buildHeroModel,
  type HeroModelInput,
} from '../../../../packages/types/src/device/hero/build-hero-model.ts'
import {
  resolveHeroModel,
  resolveHeroRow,
} from '../../../../packages/types/src/device/hero/hero-resolve.ts'
import type { HeroModel } from '../../../../packages/types/src/device/hero/hero-model.ts'
import type { HeroRowModel } from '../../../../packages/types/src/device/hero/hero-row.ts'
import { projectDeviceRow } from '../../../../packages/types/src/device/hero/hero-row.ts'
import { frameworkCatalogLookup } from '../../../../packages/types/src/i18n/framework-catalogs-node.ts'

/** The wire model of a device, as `heroLayout.getHeroModel` answers it. */
export function wireHeroModel(input: HeroModelInput): HeroModel {
  return resolveHeroModel(buildHeroModel(input), (locale) => frameworkCatalogLookup(locale))
}

/** The wire row of a device, as `heroLayout.getRowModels` answers it. */
export function wireHeroRow(input: HeroModelInput): HeroRowModel {
  return resolveHeroRow(projectDeviceRow(buildHeroModel(input)), (locale) =>
    frameworkCatalogLookup(locale),
  )
}
