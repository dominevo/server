/**
 * Reads the server-wide default language from `system-settings` /
 * `server.defaultLanguage`. Read-only: the only writer is the `system-config`
 * addon's form. Unset, damaged or unreadable all answer the shipped default
 * locale (a failed read says so in the log).
 */
import type { IScopedLogger, Locale } from '@dominevo/types'
import {
  DEFAULT_LOCALE,
  errMsg,
  resolveServerLanguage,
  SERVER_LANGUAGE_SETTING_KEY,
} from '@dominevo/types'
import type { SettingsStoreGateway } from './site-location.js'

const SYSTEM_SETTINGS_COLLECTION = 'system-settings'

export interface ServerLanguageReaderDeps {
  readonly store: Pick<SettingsStoreGateway, 'get'>
  readonly logger?: IScopedLogger
}

export class ServerLanguageReader {
  constructor(private readonly deps: ServerLanguageReaderDeps) {}

  async read(): Promise<Locale> {
    try {
      const stored = await this.deps.store.get({
        collection: SYSTEM_SETTINGS_COLLECTION,
        key: SERVER_LANGUAGE_SETTING_KEY,
      })
      return resolveServerLanguage(stored)
    } catch (err: unknown) {
      this.deps.logger?.warn('server default language read failed - answering the default', {
        meta: { error: errMsg(err) },
      })
      return DEFAULT_LOCALE
    }
  }
}
