/**
 * The hero answers a fixture serves are the WIRE the hub sends: every text a
 * `{ en, it }` pair. The builders return drafts (texts are catalog phrases), so a
 * fixture builds through these helpers, which resolve with the shipped catalogs
 * the way the hub does. A helper starting with `_` is not an area.
 *
 * Fixtures are loaded by the harness page, so the catalogs are imported as JSON
 * here: the hub's own loader reads them from disk and cannot run in a browser.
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
import { freshTranslations } from '../../../../packages/types/src/i18n/catalog-freshness.ts'
import type { CatalogFile, CatalogLookup } from '../../../../packages/types/src/i18n/translation.ts'
import {
  projectDeviceTile,
  resolveDeviceTile,
} from '../../../../packages/types/src/device/tile/project-device-tile.ts'
import { projectDeviceDetail } from '../../../../packages/types/src/device/tile/project-device-detail.ts'
import type { DeviceDetail } from '../../../../packages/types/src/device/tile/detail-schema.ts'
import capsEn from '../../../../packages/types/i18n/caps/en.json'
import capsIt from '../../../../packages/types/i18n/caps/it.json'
import capsItSources from '../../../../packages/types/i18n/caps/sources/it.json'
import vocabEn from '../../../../packages/types/i18n/vocab/en.json'
import vocabIt from '../../../../packages/types/i18n/vocab/it.json'
import vocabItSources from '../../../../packages/types/i18n/vocab/sources/it.json'

/** Italian as the hub serves it: a translation whose English moved is not served. */
const ITALIAN: Readonly<Record<string, CatalogFile>> = {
  caps: freshTranslations(capsEn, capsIt, capsItSources).kept,
  vocab: freshTranslations(vocabEn, vocabIt, vocabItSources).kept,
}

/** English answers nothing: the phrase's own English is the text. */
function frameworkCatalogLookup(locale: string): CatalogLookup {
  if (locale !== 'it') return () => undefined
  return (ns, key) => ITALIAN[ns]?.[key]
}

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

/** The detail of a device with its tile, as `deviceTiles.getDetail` answers it in one language. */
export function wireDetail(input: HeroModelInput, locale: string): DeviceDetail {
  const model = buildHeroModel(input)
  const lookup = frameworkCatalogLookup(locale)
  const { id } = input.device
  const tile = resolveDeviceTile(
    projectDeviceTile(model, {
      ref: { kind: 'device', deviceId: id },
      authority: id,
      at: input.now,
      talk: false,
    }),
    lookup,
  )
  return projectDeviceDetail(model, tile, lookup, input.slices)
}
