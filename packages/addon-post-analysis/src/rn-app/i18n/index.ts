import { APP_EN, APP_IT } from './app-strings.js'
import { ACTIVITY_EN, ACTIVITY_IT } from './activity-strings.js'
import { ALARM_EN, ALARM_IT } from './alarm-strings.js'
import { GROUP_EN, GROUP_IT } from './group-strings.js'
import { INBOX_EN, INBOX_IT } from './inbox-strings.js'
import { RULE_HISTORY_EN, RULE_HISTORY_IT } from './rule-history-strings.js'
import { RULE_TEST_EN, RULE_TEST_IT } from './rule-test-strings.js'
import { EDITOR_EN } from './editor-strings-en.js'
import { EDITOR_IT } from './editor-strings-it.js'
import { createTranslate, type NcCatalog, type Translate } from './translate.js'

/** The app's own strings, one flat map per language. */
export const EN: NcCatalog = {
  locale: 'en',
  strings: {
    ...APP_EN,
    ...EDITOR_EN,
    ...ALARM_EN,
    ...RULE_HISTORY_EN,
    ...RULE_TEST_EN,
    ...ACTIVITY_EN,
    ...INBOX_EN,
    ...GROUP_EN,
  },
}
export const IT: NcCatalog = {
  locale: 'it',
  strings: {
    ...APP_IT,
    ...EDITOR_IT,
    ...ALARM_IT,
    ...RULE_HISTORY_IT,
    ...RULE_TEST_IT,
    ...ACTIVITY_IT,
    ...INBOX_IT,
    ...GROUP_IT,
  },
}

const CATALOGS: readonly NcCatalog[] = [EN, IT]

/** The translator for a resolved viewer language; a language the app has no catalog for reads English. */
export function translatorFor(language: string): Translate {
  return createTranslate(CATALOGS.find((c) => c.locale === language) ?? EN, EN)
}

export type { Translate }
