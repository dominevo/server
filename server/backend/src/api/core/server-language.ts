/**
 * Reads the server-wide default language from `system-settings` /
 * `server.defaultLanguage`. Read-only: the only writer is the `system-config`
 * addon's form. Unset, damaged or unreadable all answer the shipped default
 * locale; a failed read answers `null` (unknown, never a made-up language) and says so in the log.
 */
import type { ContentLanguage, IScopedLogger } from '@dominevo/types'
import { errMsg, resolveServerLanguage, SERVER_LANGUAGE_SETTING_KEY } from '@dominevo/types'
import type { SettingsStoreGateway } from './site-location.js'

const SYSTEM_SETTINGS_COLLECTION = 'system-settings'

export interface ServerLanguageReaderDeps {
  readonly store: Pick<SettingsStoreGateway, 'get'>
  readonly logger?: IScopedLogger
}

export class ServerLanguageReader {
  constructor(private readonly deps: ServerLanguageReaderDeps) {}

  /** The language, or `null` when the store could not be read. */
  async read(): Promise<ContentLanguage | null> {
    try {
      const stored = await this.deps.store.get({
        collection: SYSTEM_SETTINGS_COLLECTION,
        key: SERVER_LANGUAGE_SETTING_KEY,
      })
      return resolveServerLanguage(stored)
    } catch (err: unknown) {
      this.deps.logger?.warn('server default language read failed - answering unknown', {
        meta: { error: errMsg(err) },
      })
      return null
    }
  }
}
