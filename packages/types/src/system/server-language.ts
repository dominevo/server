import { ContentLanguageSchema, type ContentLanguage } from '../i18n/content-languages.js'
import { DEFAULT_LOCALE } from '../i18n/locales.js'

/**
 * The server-wide default language: ONE `system-settings` row,
 * `server.defaultLanguage`, edited on System -> Settings.
 *
 * It is what a text with no caller language is shown in (library metadata, for
 * one). Nothing writes it by itself: an unset or damaged row reads as the
 * shipped default (English), so a reader never has to handle "unknown".
 */

/** The `system-settings` key of the stored language. */
export const SERVER_LANGUAGE_SETTING_KEY = 'server.defaultLanguage'

/** The bootstrap-form field key (and the `server` section key). */
export const SERVER_LANGUAGE_FIELD = 'defaultLanguage'

/** A stored value (whatever the row held, `undefined` when unset) as a content language. */
export function resolveServerLanguage(stored: unknown): ContentLanguage {
  const parsed = ContentLanguageSchema.safeParse(stored)
  return parsed.success ? parsed.data : DEFAULT_LOCALE
}
