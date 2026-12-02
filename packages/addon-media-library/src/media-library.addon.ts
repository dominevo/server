/**
 * media-library — the catalogue of the self-hosted media stack (D1120): arr apps give structure,
 * folders give the rest, ONE ffmpeg report per changed file gives the streams, and each user's
 * place in every item is kept here. Bytes leave through two data-plane routes served by item id.
 */
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  addressRoleSourceCapability,
  type ConfigUISchema,
  type IAddressRoleSourceProvider,
  type IAppSourceProvider,
  BaseAddon,
  appSourceCapability,
  mediaLibraryCapability,
  type ProviderRegistration,
} from '@dominevo/types'
import { buildAddressRoles } from './address-roles.js'
import { buildApp } from './app-source.js'
import { httpArrFetch } from './arr-client.js'
import { settingsStoreDb } from './db-adapter.js'
import { createFilePlaneHandler } from './file-plane.js'
import { walkFolder } from './folder-walker.js'
import { createTvmazeProvider } from './tvmaze.js'
import { createFfmpegFrameGrabber } from './image-source.js'
import { createImagePlaneHandler, httpImageFetch, httpRemoteFetch } from './img-plane.js'
import { FILE_PLANE_PREFIX, IMG_PLANE_PREFIX, LibraryStore } from './library-store.js'
import { createFfmpegProber } from './probe.js'
import { createMediaLibraryProvider } from './provider.js'
import { ScanController } from './scan-controller.js'
import {
  MEDIA_LIBRARY_CLUSTER_SCHEMA,
  MediaLibrarySettingsSchema,
  type MediaLibrarySettings,
  SETTINGS_CAP,
  resolveSources,
} from './settings.js'

const IMG_CACHE_DIR = 'img-cache'

export class MediaLibraryAddon extends BaseAddon<Record<string, never>> {
  private scans: ScanController | null = null

  constructor() {
    super({})
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['media-library']
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    return cap === 'media-library' ? MEDIA_LIBRARY_CLUSTER_SCHEMA : null
  }

  private readSettings(): Promise<MediaLibrarySettings> {
    return this.clusterSettings(SETTINGS_CAP, MediaLibrarySettingsSchema).get()
  }

  protected override async onScopedSettingsChanged(): Promise<void> {
    const settings = await this.readSettings()
    this.scans?.schedule(settings.rescanMinutes)
    this.scans?.start('settings')
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const { ctx } = this
    const logger = ctx.logger
    const db = settingsStoreDb(ctx.api.settingsStore)
    const store = new LibraryStore(db, logger)
    await store.init()

    const ffmpeg = await ctx.deps.ensureFfmpeg()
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
        now: () => Date.now(),
      },
      async () => resolveSources(await this.readSettings()),
      logger,
    )
    this.scans = scans

    // Where a catalogued file may live: the folder roots and where each arr library is mounted.
    const roots = async (): Promise<readonly string[]> => {
      const settings = await this.readSettings()
      return [
        ...resolveSources(settings).folderRoots,
        settings.seriesPathTo || settings.seriesPathFrom,
        settings.moviesPathTo || settings.moviesPathFrom,
      ].filter((root) => root !== '')
    }

    await ctx.dataPlane?.serve({
      prefix: FILE_PLANE_PREFIX,
      access: 'authenticated',
      handler: createFilePlaneHandler({
        lookup: async (itemId) => (await store.playableFile(itemId))?.path ?? null,
        roots,
        logger,
      }),
    })
    await ctx.dataPlane?.serve({
      prefix: IMG_PLANE_PREFIX,
      access: 'authenticated',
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

    const apps: IAppSourceProvider = { listApps: async () => [buildApp()] }
    const addressRoles: IAddressRoleSourceProvider = {
      listAddressRoles: async () => buildAddressRoles(),
    }
    logger.info('media-library initialized')
    return [
      {
        capability: mediaLibraryCapability,
        provider: createMediaLibraryProvider(store, scans),
      },
      { capability: appSourceCapability, provider: apps },
      { capability: addressRoleSourceCapability, provider: addressRoles },
    ]
  }

  protected override async onShutdown(): Promise<void> {
    this.scans?.stop()
    this.scans = null
  }
}

export default MediaLibraryAddon
