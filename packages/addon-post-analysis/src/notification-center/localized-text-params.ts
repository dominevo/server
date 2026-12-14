/**
 * The frozen keyed params of a system event row, spoken in the recipient's
 * language. One function for the single notification and for a state-summary
 * line, so the same row reads the same in both.
 */
import { frameworkCatalogLookup, installedCatalogLookup } from '@dominevo/types/node'
import {
  localizedEventLabelParam,
  localizedFaultParams,
  localizedItemParam,
} from './keyed-label-params.js'
import type { NcTextCatalog } from './text-catalog.js'

/** The item's noun in the notification language. An unknown key keeps the frozen label. */
export function localizedConsumableItem(
  texts: NcTextCatalog,
  params: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const key = params?.['itemKey']
  if (key === undefined || key.length === 0) return {}
  const catalogKey = `consumable.item.${key}`
  if (!texts.has(catalogKey)) return {}
  const label = texts.text({ key: catalogKey })
  return label.length === 0 ? {} : { item: label }
}

/** `{{item}}`, the fault words and `{{eventLabel}}` of a row, in `texts.language`. */
export function localizedRowParams(
  texts: NcTextCatalog,
  params: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  return {
    ...localizedConsumableItem(texts, params),
    // The provider's own words, from the framework catalog in the recipient's language.
    ...localizedItemParam(params, frameworkCatalogLookup(texts.language)),
    ...localizedFaultParams(params, frameworkCatalogLookup(texts.language)),
    // An addon event's label is a key in the ADDON's namespace: only installed catalogs hold it.
    ...localizedEventLabelParam(params, installedCatalogLookup(texts.language)),
  }
}
