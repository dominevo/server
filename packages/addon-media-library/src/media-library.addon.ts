/**
 * media-library — the catalogue of the self-hosted media stack (D1120): arr apps give structure,
 * folders give the rest, ONE ffmpeg report per changed file gives the streams, and each user's
 * place in every item is kept here. Bytes leave through two data-plane routes served by item id.
 */
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  addressRoleSourceCapability,
  type ConfigUISchema,
  type IAddressRoleSourceProvider,
  type IAppSourceProvider,
  BaseAddon,
  isSecretMarker,
  appSourceCapability,
  mediaLibraryCapability,
  type AddonInitResult,
} from '@dominevo/types'
import { buildAddressRoles } from './address-roles.js'
import { buildApp, buildPluginApp } from './app-source.js'
import { readPluginVersion } from './rn-app/plugin-version.js'
import { httpArrFetch } from './arr-client.js'
import { settingsStoreDb } from './db-adapter.js'
import {
  hasLegacyProviderKeys,
  LEGACY_PROVIDER_KEYS,
  fillMissingKeys,
  LEGACY_SECRET_KEYS,
  rowHoldsKey,
  providerRowsFromLegacy,
} from './settings-migration.js'
import { resolveServable } from './servable.js'
import { createFilePlaneHandler } from './file-plane.js'
import { createSubtitlePlaneHandler } from './subtitle-plane.js'
import { createTrickplayPlaneHandler } from './trickplay-plane.js'
import { createFfmpegTrickplayGenerator, TrickplayService } from './trickplay.js'
import { walkFolder } from './folder-walker.js'
import { mediaLibraryActions } from './custom-actions.js'
import { PlexClient } from './plex-client.js'
import { PlexImportController, type PlexImportDeps } from './plex-import.js'
import { createAnilistProvider } from './anilist.js'
import { createFanartProvider } from './fanart.js'
import { createOmdbProvider } from './omdb.js'
import { ServerLanguage } from './server-language.js'
import { createTmdbProvider, tmdbLanguageOf } from './tmdb.js'
import { createTvdbProvider } from './tvdb.js'
import { createTvmazeProvider } from './tvmaze.js'
import { createFfmpegFrameGrabber } from './image-source.js'
import { createImagePlaneHandler, httpImageFetch, httpRemoteFetch } from './img-plane.js'
import {
  FILE_PLANE_PREFIX,
  IMG_PLANE_PREFIX,
  LibraryStore,
  SUBTITLE_PLANE_PREFIX,
  TRICKPLAY_PLANE_PREFIX,
  trickplayBaseOf,
} from './library-store.js'
import { createFfmpegProber } from './probe.js'
import { createMediaLibraryProvider } from './provider.js'
import { ScanController } from './scan-controller.js'
import {
  MEDIA_LIBRARY_CLUSTER_SCHEMA,
  MediaLibrarySettingsSchema,
  MetadataProviderRowSchema,
  type MediaLibrarySettings,
  SETTINGS_CAP,
  resolvePlex,
  resolveSources,
} from './settings.js'

const IMG_CACHE_DIR = 'img-cache'
const TRICKPLAY_CACHE_DIR = 'trickplay'

export class MediaLibraryAddon extends BaseAddon<Record<string, never>> {
  private scans: ScanController | null = null
  /** The trickplay switch, held in memory: the generator reads it off the settings path. */
  private trickplayOn = true

  constructor() {
    super({})
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['media-library']
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    return cap === 'media-library' ? MEDIA_LIBRARY_CLUSTER_SCHEMA : null
  }

  protected readSettings(): Promise<MediaLibrarySettings> {
    return this.clusterSettings(SETTINGS_CAP, MediaLibrarySettingsSchema).get()
  }

  protected override async onScopedSettingsChanged(): Promise<void> {
    const settings = await this.readSettings()
    this.trickplayOn = settings.trickplay
    this.scans?.schedule(settings.rescanMinutes)
    this.scans?.start('settings')
  }

  /**
   * One-time, idempotent: the metadata settings of earlier versions (an order string, switches and
   * four keys) become the `metadataProviders` list. The rows are written first, so each key leaves
   * through the normal secret write into a keychain ref addressed by its row id (D787). An old key
   * is released only once its row holds a stored key (a marker counts), and nothing at all is
   * touched while an old secret cannot be read (the keychain is locked): the next boot retries.
   */
  protected async migrateLegacyProviderSettings(): Promise<void> {
    const stored = await this.resolveGlobalStore(undefined, SETTINGS_CAP)
    if (!hasLegacyProviderKeys(stored)) return
    const unreadable = LEGACY_SECRET_KEYS.filter((key) => isSecretMarker(stored[key]))
    if (unreadable.length > 0) {
      this.ctx.logger.warn(
        'media-library provider migration postponed: a stored key is unreadable',
        {
          meta: { keys: unreadable },
        },
      )
      return
    }
    const parsed = z.array(MetadataProviderRowSchema).safeParse(stored['metadataProviders'] ?? [])
    if (!parsed.success) {
      this.ctx.logger.warn('media-library provider migration postponed: the stored list is invalid')
      return
    }
    const rows =
      parsed.data.length === 0
        ? providerRowsFromLegacy(stored)
        : fillMissingKeys(parsed.data, stored)
    if (JSON.stringify(rows) !== JSON.stringify(parsed.data)) {
      await this.clusterSettings(SETTINGS_CAP, MediaLibrarySettingsSchema).patch({
        metadataProviders: rows,
      })
    }
    const after = await this.resolveGlobalStore(undefined, SETTINGS_CAP)
    const held = z.array(MetadataProviderRowSchema).safeParse(after['metadataProviders'])
    const present = LEGACY_PROVIDER_KEYS.filter((key) => stored[key] !== undefined)
    const releasable = present.filter(
      (key) =>
        !LEGACY_SECRET_KEYS.some((secret) => secret === key) ||
        (typeof stored[key] === 'string' && stored[key] === '') ||
        (held.success && rowHoldsKey(held.data, key)),
    )
    const secrets = releasable.filter((key) => LEGACY_SECRET_KEYS.some((s) => s === key))
    // A stored key is released through the keychain first: a plain unset of a marker would leave it
    // behind, pointing at a value that is gone.
    await this.clearSecrets(secrets)
    const outcome = await this.unsetStoredSettingsKeys(releasable)
    this.ctx.logger.info('media-library provider settings migrated to the provider list', {
      meta: {
        removed: outcome.removed.length,
        kept: present.length - releasable.length,
      },
    })
  }

  /** A failed migration never stops the boot: the old keys stay and the next boot retries. */
  protected async migrateProviderSettingsOrKeepOld(): Promise<void> {
    try {
      await this.migrateLegacyProviderSettings()
    } catch (error) {
      this.ctx.logger.warn('media-library provider migration failed; the old settings are kept', {
        meta: { step: 'migrateLegacyProviderSettings', error: String(error) },
      })
    }
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    await this.migrateProviderSettingsOrKeepOld()
    const { ctx } = this
    const logger = ctx.logger
    const db = settingsStoreDb(ctx.api.settingsStore)
    // The server's default language: read off the hot path, answered from memory, English when unknown.
    const serverLanguage = new ServerLanguage(
      async () => (await ctx.api.system.info.query()).defaultLanguage,
      () => Date.now(),
      logger,
    )
    await serverLanguage.refresh()
    const ffmpeg = await ctx.deps.ensureFfmpeg()
    // Where a catalogued file may live: the folder roots and where each arr library is mounted.
    const roots = async (): Promise<readonly string[]> => {
      const settings = await this.readSettings()
      return [
        ...resolveSources(settings).folderRoots,
        settings.seriesPathTo || settings.seriesPathFrom,
        settings.moviesPathTo || settings.moviesPathFrom,
      ].filter((root) => root !== '')
    }

    this.trickplayOn = (await this.readSettings()).trickplay
    const trickplay = new TrickplayService({
      cacheDir: join(ctx.dataDir, TRICKPLAY_CACHE_DIR),
      generate: createFfmpegTrickplayGenerator(ffmpeg),
      enabled: () => this.trickplayOn,
      inRoots: async (path) => (await resolveServable(path, await roots())) !== null,
      logger,
      now: () => Date.now(),
    })
    const store = new LibraryStore(
      db,
      logger,
      () => serverLanguage.current(),
      undefined,
      undefined,
      trickplay,
    )
    await store.init()
    const scans = new ScanController(
      {
        db,
        logger,
        arrFetch: httpArrFetch,
        walk: walkFolder,
        stat: async (path) => {
          try {
            const info = await stat(path)
            return info.isFile() ? { size: info.size, mtimeMs: Math.floor(info.mtimeMs) } : null
          } catch {
            return null
          }
        },
        probe: createFfmpegProber(ffmpeg),
        providers: [createTvmazeProvider({ fetch: httpRemoteFetch })],
        language: async () => {
          await serverLanguage.refresh()
          return serverLanguage.current()
        },
        createTmdb: (token, language) =>
          createTmdbProvider({
            fetch: httpRemoteFetch,
            token,
            language: tmdbLanguageOf(language),
          }),
        createTvdb: (apiKey) => createTvdbProvider({ fetch: httpRemoteFetch, apiKey }),
        createOmdb: (apiKey) => createOmdbProvider({ fetch: httpRemoteFetch, apiKey }),
        createFanart: (apiKey) => createFanartProvider({ fetch: httpRemoteFetch, apiKey }),
        createAnilist: () => createAnilistProvider({ fetch: httpRemoteFetch }),
        now: () => Date.now(),
      },
      async () => resolveSources(await this.readSettings()),
      logger,
      async () => {
        if (!this.trickplayOn) return
        for (const source of await store.trickplaySources())
          await trickplay.request(source, trickplayBaseOf(source.itemId))
      },
    )
    this.scans = scans

    const plexImports = new PlexImportController(logger, () => Date.now())
    const startPlex = async (
      mode: 'preview' | 'run',
    ): Promise<{ started: boolean; message: string }> => {
      const plex = resolvePlex(await this.readSettings())
      if (plex === null)
        throw new Error('Plex is not configured: set the server URL and the token first')
      const build = (): PlexImportDeps => ({
        plex: new PlexClient({ baseUrl: plex.baseUrl, token: plex.token }),
        store,
        db,
        listUsers: async () => ctx.api.userManagement.listUsers.query(),
        pathFrom: plex.pathFrom,
        pathTo: plex.pathTo,
        userMap: plex.userMap,
        logger,
        now: () => Date.now(),
      })
      const started = plexImports.start(mode, build, [plex.token], (report) => {
        // New pins take effect on the next scan: start it so the ids are used without waiting.
        if (mode === 'run' && report.pins > 0) scans.start('manual')
      })
      return {
        started,
        message: started
          ? `Plex ${mode === 'run' ? 'import' : 'preview'} started: read the report with plexImportStatus`
          : 'A Plex import is already running',
      }
    }

    await ctx.dataPlane?.serve({
      prefix: FILE_PLANE_PREFIX,
      access: 'viewer',
      handler: createFilePlaneHandler({
        lookup: async (itemId) => (await store.playableFile(itemId))?.path ?? null,
        roots,
        logger,
      }),
    })
    await ctx.dataPlane?.serve({
      prefix: SUBTITLE_PLANE_PREFIX,
      access: 'viewer',
      handler: createSubtitlePlaneHandler({
        sidecars: (itemId) => store.subtitleSidecars(itemId),
        roots,
        logger,
      }),
    })
    await ctx.dataPlane?.serve({
      prefix: TRICKPLAY_PLANE_PREFIX,
      access: 'viewer',
      handler: createTrickplayPlaneHandler({
        source: (itemId) => store.trickplaySource(itemId),
        cache: trickplay,
        roots,
        logger,
      }),
    })
    await ctx.dataPlane?.serve({
      prefix: IMG_PLANE_PREFIX,
      access: 'viewer',
      handler: createImagePlaneHandler({
        source: (itemId, which) => store.imageSource(itemId, which),
        arrSource: async (sourceId) => {
          const sources = resolveSources(await this.readSettings())
          return sourceId === 'arr-series'
            ? sources.series
            : sourceId === 'arr-movies'
              ? sources.movies
              : null
        },
        cacheDir: join(ctx.dataDir, IMG_CACHE_DIR),
        fetchImage: httpImageFetch,
        fetchRemote: httpRemoteFetch,
        roots,
        grabFrame: createFfmpegFrameGrabber(ffmpeg),
        logger,
      }),
    })

    const settings = await this.readSettings()
    scans.schedule(settings.rescanMinutes)
    scans.start('boot')

    const apps: IAppSourceProvider = {
      listApps: async () => {
        // dist/media-library.addon.js → the package root is one level up.
        const pluginVersion = readPluginVersion(join(__dirname, '..'))
        return pluginVersion === null ? [buildApp()] : [buildApp(), buildPluginApp(pluginVersion)]
      },
    }
    const addressRoles: IAddressRoleSourceProvider = {
      listAddressRoles: async () => buildAddressRoles(),
    }
    logger.info('media-library initialized')
    return {
      providers: [
        {
          capability: mediaLibraryCapability,
          provider: createMediaLibraryProvider(store, scans),
        },
        { capability: appSourceCapability, provider: apps },
        { capability: addressRoleSourceCapability, provider: addressRoles },
      ],
      customActions: mediaLibraryActions,
      actionHandlers: {
        plexImportPreview: async () => startPlex('preview'),
        plexImportRun: async () => startPlex('run'),
        plexImportStatus: async () => plexImports.status(),
      },
    }
  }

  protected override async onShutdown(): Promise<void> {
    this.scans?.stop()
    this.scans = null
  }
}

export { mediaLibraryActions as customActions } from './custom-actions.js'

export default MediaLibraryAddon
