import { NEUTRAL_ALERT_BODY } from '../push/push-payload.js'
import {
  type CatalogLang,
  type CatalogLookup,
  type ContentLanguage,
  type Phrase,
  englishLookup,
  phraseText,
  uiLocaleFor,
} from '@dominevo/types'

/**
 * The texts of the doorbell notifications (D1160), in the addon's own catalog
 * (`i18n/<lang>.json`, namespace `provider-personal-devices`). The English stays on the phrase,
 * so a missing key or an unread language is English, never a blank.
 */

const TITLE: Phrase = {
  key: 'server:personalDevicesAddon.call.doorbellTitle',
  en: 'Doorbell',
}
const PRESS_BODY: Phrase = {
  key: 'server:personalDevicesAddon.call.pressBody',
  en: 'Someone is at the door',
}
const MISSED_BODY: Phrase = {
  key: 'server:personalDevicesAddon.call.missedBody',
  en: 'Missed call from the doorbell',
}

export interface DoorbellCallTexts {
  /** Shown when the camera has no name to show. */
  readonly title: string
  readonly pressBody: string
  readonly missedBody: string
}

/** The texts in the language `lookup` serves. */
export function doorbellCallTexts(lookup: CatalogLookup): DoorbellCallTexts {
  return {
    title: phraseText(TITLE, lookup),
    pressBody: phraseText(PRESS_BODY, lookup),
    missedBody: phraseText(MISSED_BODY, lookup),
  }
}

export const DOORBELL_CALL_ENGLISH: DoorbellCallTexts = doorbellCallTexts(englishLookup)

/** Where the hub's language and its catalogs come from. */
export interface DoorbellCallTextSources {
  /** The server-wide default language; `null` when it could not be read. */
  defaultLanguage(): Promise<ContentLanguage | null>
  lookup(language: CatalogLang): CatalogLookup
}

/** The texts in the hub's default language; English when that language is not known. */
export async function readDoorbellCallTexts(
  sources: DoorbellCallTextSources,
): Promise<DoorbellCallTexts> {
  const language = await sources.defaultLanguage()
  if (language === null) return DOORBELL_CALL_ENGLISH
  return doorbellCallTexts(sources.lookup(uiLocaleFor(language)))
}

const NEUTRAL_BODY: Phrase = {
  key: 'server:personalDevicesAddon.push.neutralBody',
  en: NEUTRAL_ALERT_BODY,
}

/** The neutral visible banner body of a push, in the hub's default language (English when unknown). */
export async function readNeutralAlertBody(sources: DoorbellCallTextSources): Promise<string> {
  const language = await sources.defaultLanguage()
  return phraseText(
    NEUTRAL_BODY,
    language === null ? englishLookup : sources.lookup(uiLocaleFor(language)),
  )
}

/** The one call of the hub's system info the neutral body needs: the default language. */
export interface SystemInfoApi {
  readonly system: {
    readonly info: {
      query(): Promise<{ readonly defaultLanguage: ContentLanguage | null }>
    }
  }
}

/**
 * The `neutralBody` port of the push service: the neutral banner line in the language the hub's
 * `system.info` names, read through `ctx.api` and the catalogs this package ships.
 */
export function neutralBodyPort(api: SystemInfoApi, lookup: DoorbellCallTextSources['lookup']) {
  return (): Promise<string> =>
    readNeutralAlertBody({
      defaultLanguage: async () => (await api.system.info.query()).defaultLanguage,
      lookup,
    })
}
