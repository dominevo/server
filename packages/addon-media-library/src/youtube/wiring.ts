/** YouTube's dependencies as the running addon provides them: `ctx.api`, the store, the settings. */
import type { AddonApi, IScopedLogger, YoutubeKeyCheck } from '@dominevo/types'
import type { LibraryDb } from '../db.js'
import { httpRemoteFetch } from '../remote-fetch.js'
import type { AgeLimit } from '../visibility.js'
import type { AccountsState } from './accounts.js'
import type { YoutubeDeps } from './index.js'
import type { LinkSaver } from './save.js'
import {
  keyCheckMessage,
  youtubeSettingsOf,
  type YoutubeStoredSettings,
} from './settings-section.js'

export const MEDIA_LIBRARY_ADDON_ID = 'media-library'
const LINK_SAVE_CAP = 'media-link-save'

type WiringApi = Pick<AddonApi, 'addons' | 'localNetwork' | 'mediaLinkSave' | 'userManagement'>

export interface YoutubeWiring {
  readonly api: WiringApi
  readonly db: LibraryDb
  readonly logger: IScopedLogger
  readonly settings: () => Promise<YoutubeStoredSettings>
  /** The library's folders for videos: where a saved copy may go. */
  readonly videoRoots: () => Promise<readonly string[]>
  readonly hasHiddenAlbum: (userId: string, name: string) => Promise<boolean>
  readonly accountsState: AccountsState
  readonly ageLimitOf: (userId: string) => Promise<AgeLimit>
  readonly mayUseMedia: (userId: string) => Promise<boolean>
}

/** Whoever provides `media-link-save`, reached through `ctx.api` alone. */
export function createLinkSaver(api: WiringApi): LinkSaver {
  return {
    presence: async () => {
      try {
        const providers = await api.addons.listCapabilityProviders.query({ capName: LINK_SAVE_CAP })
        return providers.length > 0 ? 'present' : 'absent'
      } catch {
        // Not answered is not "nobody": the setting says it could not be asked.
        return 'unknown'
      }
    },
    save: (request) => api.mediaLinkSave.save.mutate(request),
    status: (requestId) => api.mediaLinkSave.status.query({ requestId }),
  }
}

export function youtubeWiring(wiring: YoutubeWiring): YoutubeDeps {
  const { api } = wiring
  return {
    addonId: MEDIA_LIBRARY_ADDON_ID,
    db: wiring.db,
    fetch: httpRemoteFetch,
    settings: async () => youtubeSettingsOf(await wiring.settings()),
    accountsState: wiring.accountsState,
    ageLimitOf: wiring.ageLimitOf,
    mayUseMedia: wiring.mayUseMedia,
    // The address people reach the hub at from outside, as the Network page resolves it; never an env var.
    publicOrigin: async () =>
      (await api.localNetwork.getAddresses.query()).roles.publicEndpoint.resolved,
    people: async () =>
      (await api.userManagement.listUsers.query()).map((user) => ({
        id: user.id,
        name: user.displayName ?? user.username,
      })),
    saver: createLinkSaver(api),
    videoRoots: wiring.videoRoots,
    hasHiddenAlbum: wiring.hasHiddenAlbum,
    logger: wiring.logger,
    now: () => Date.now(),
  }
}

/** The settings button's answer: the check in words. */
export function youtubeCheckAnswer(check: YoutubeKeyCheck): { started: boolean; message: string } {
  return { started: check.result === 'works', message: keyCheckMessage(check) }
}
