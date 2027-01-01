import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
/**
 * media-library — the catalogue of the self-hosted media stack (D1120): arr apps give structure,
 * folders give the rest, ONE ffmpeg report per changed file gives the streams, and each user's
 * place in every item is kept here. Bytes leave through two data-plane routes served by item id.
 */
import { readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  addressRoleSourceCapability,
  type ConfigUISchema,
  type ConfigUISchemaWithValues,
  type ScopedSettingsScope,
  type IAddressRoleSourceProvider,
  type IAppSourceProvider,
  BaseAddon,
  appSourceCapability,
  mediaLibraryCapability,
  mediaCastCapability,
  mediaYoutubeCapability,
  addonRoutesCapability,
  buildAddonRouteProvider,
  type AddonInitResult,
  EventCategory,
  auditSourceCapability,
  notificationAudienceCapability,
  notificationAnswersCapability,
  type IAuditSourceProvider,
} from '@dominevo/types'
import { notificationSourceCapability } from '@dominevo/types/notification-source'
import { buildAddressRoles } from './address-roles.js'
import {
  createCastProgressSink,
  createCastReceivers,
  createCastSource,
  createMediaCastProvider,
} from './cast/cast-provider.js'
import { type CastSessions, createCastSessions } from './cast/cast-sessions.js'
import { buildApp, PLUGIN_HOST_API } from './app-source.js'
import { createAudienceProvider } from './audience-provider.js'
import {
  createMediaNotifications,
  readyRecordKinds,
  releaseRecordKinds,
} from './notifications/index.js'
import type { PeopleReads } from './notifications/people.js'
import type { ReadySender } from './notifications/ready-sender.js'
import type { ReleaseProducer } from './notifications/releases/release-producer.js'
import type { ReleaseSeeder } from './notifications/releases/release-seed.js'
import { createMoveEndedTeller } from './notifications/move-ended.js'
import { localeOf } from './notifications/texts.js'
import { TITLE_SECRET_KEY } from './notifications/title-tokens.js'
import { readAppEntry } from '@dominevo/types/node'
import { httpArrFetch } from './arr-client.js'
import { settingsStoreDb } from './db-adapter.js'
import {
  FILLED_FOLDERS_KEY,
  type FilledFolders,
  FilledFoldersSchema,
  lookAtFolder,
  NO_FILLED_FOLDERS,
} from './library-health.js'
import { resolveServable } from './servable.js'
import { AnalysisGate, type AnalysisSettings } from './analysis-gate.js'
import { createFilePlaneHandler } from './file-plane.js'
import { createLinkMakers } from './link-makers.js'
import { readKeyframeIndex } from './keyframe-index.js'
import { createMediaStreams, fileVersionOf } from './stream-session.js'
import { servableSubtitleFiles } from './stream-subtitles.js'
import { createLinkPlaneHandler } from './playback-link-plane.js'
import { LINK_PLANE_PREFIX } from './playback-link.js'
import { createLinkSecret, LINK_SECRET_KEY } from './playback-link-secret.js'
import {
  createYoutube,
  StoredAccountsSchema,
  type Youtube,
  YOUTUBE_ACCOUNT_SECRET_PATHS,
  YOUTUBE_ACCOUNTS_KEY,
} from './youtube/index.js'
import { MEDIA_LIBRARY_ADDON_ID, youtubeCheckAnswer, youtubeWiring } from './youtube/wiring.js'
import {
  YOUTUBE_CLUSTER_SCHEMA,
  YOUTUBE_SETTINGS_CAP,
  YoutubeSettingsSchema,
} from './youtube/settings-section.js'
import { forPerson, noLongerServed } from './plane-access.js'
import { createSubtitlePlaneHandler } from './subtitle-plane.js'
import { readOpenSubtitlesKey } from './app-keys.js'
import { createSubtitleService, OnlineSubtitleStore } from './online-subtitles.js'
import { createOpenSubtitlesClient, packageVersionOf } from './opensubtitles.js'
import { MarkerStore } from './marker-store.js'
import { createMediaOffline, OFFLINE_PLANE_PREFIX } from './offline/index.js'
import { codeOf } from './offline/context.js'
import { createAudioMarkerDetector } from './markers.js'
import { createFfmpegAudioReader, createFfmpegVideoReader } from './markers-ffmpeg.js'
import { createVideoCreditsDetector } from './markers-video.js'
import { MarkerService } from './markers-service.js'
import { createTrickplayPlaneHandler } from './trickplay-plane.js'
import { createFfmpegTrickplayGenerator, TrickplayService } from './trickplay.js'
import { walkFolder } from './folder-walker.js'
import { mediaLibraryActions } from './custom-actions.js'
import { createItemBlockHandlers } from './item-blocks.js'
import { arrSourcesOn } from './arr-import.js'
import { FileActivity, withConversions } from './files/activity.js'
import { binDisk, relocationDisk } from './files/disk.js'
import { createMediaFiles } from './files/provider.js'
import { loadSourceFolderPins, removeFolderPins, writeFolderPins } from './folder-pins.js'
import { ArrFollowImportController } from './arr-follow-import-controller.js'
import {
  startArrFollow,
  type ArrFollowKind,
  type ArrFollowStartAnswer,
} from './arr-follow-start.js'
import { ArrImportController } from './arr-import-controller.js'
import { PlexClient } from './plex-client.js'
import { PlexImportController, type PlexImportDeps } from './plex-import.js'
import { createAnilistProvider } from './anilist.js'
import { createFanartProvider } from './fanart.js'
import { createOmdbProvider } from './omdb.js'
import { ServerLanguage } from './server-language.js'
import { createPersonNames } from './person-names.js'
import { createTmdbClient, createTmdbProvider, tmdbLanguageOf, type TmdbClient } from './tmdb.js'
import { createTvdbProvider } from './tvdb.js'
import { createTvmazeProvider } from './tvmaze.js'
import { createFfmpegFrameGrabber } from './image-source.js'
import {
  createImageLoader,
  createImagePlaneHandler,
  type ImagePlaneDeps,
  httpImageFetch,
  httpRemoteFetch,
} from './img-plane.js'
import {
  FILE_PLANE_PREFIX,
  IMG_PLANE_PREFIX,
  LibraryStore,
  SUBTITLE_PLANE_PREFIX,
  TRICKPLAY_PLANE_PREFIX,
  trickplayBaseOf,
} from './library-store.js'
import { createFfmpegProber } from './probe.js'
import { audited, createMediaLibraryProvider, withPlaybackSignal } from './provider.js'
import { createPinActions } from './pin-actions.js'
import { createAuditWriter, listMediaAudit, mediaLibraryRecordKinds } from './audit-ledger.js'
import { createHouseholdTmdb } from './household-tmdb.js'
import { StreamingSearch } from './streaming.js'
import type { ScanController } from './scan-controller.js'
import { createWatchedScans } from './watched-scans.js'
import { MatchGate } from './match-gate.js'
import { createMatchProvider, MatchService } from './match-service.js'
import { createSeasonCoverProvider, SeasonCoverService } from './season-covers.js'
import type { ScanDeps } from './scanner.js'
import { CollectionService } from './collection-service.js'
import { FollowService } from './follow-service.js'
import type { MetadataProvider } from './metadata.js'
import { MEDIA_LIBRARY_EVENTS, ReadyNotifier } from './ready-events.js'
import {
  MEDIA_LIBRARY_CLUSTER_SCHEMA,
  presentIntervals,
  storedIntervals,
  MediaLibrarySettingsSchema,
  type MediaLibrarySettings,
  SETTINGS_CAP,
  posterArrSourceOf,
  resolvePlex,
  movieRootsOf,
  resolveSources,
  resolveOpenSubtitlesAccount,
  resolveStreaming,
} from './settings.js'

const IMG_CACHE_DIR = 'img-cache'
const TRICKPLAY_CACHE_DIR = 'trickplay'
const ONLINE_SUBTITLES_DIR = 'online-subtitles'
/** Declared `never` in the manifest's `dataFolders`. */
const OFFLINE_PACKAGES_DIR = 'offline-packages'
/** How often the entries whose days are over are deleted. */
const BIN_EXPIRY_EVERY_MS = 60 * 60 * 1000

export class MediaLibraryAddon extends BaseAddon<Record<string, never>> {
  private scans: ScanController | null = null
  /** The trickplay switch, held in memory: the generator reads it off the settings path. */
  private trickplayOn = true
  /** The markers switch, held in memory like the trickplay one. */
  private markersOn = true
  /** The analysis window and pause, held in memory: the gate reads them between jobs. */
  private analysis: AnalysisSettings = {
    analysisWindowStart: '01:00',
    analysisWindowEnd: '07:00',
    analysisPauseStart: '',
    analysisPauseEnd: '',
  }
  private trickplayService: TrickplayService | null = null
  private markerService: MarkerService | null = null
  private followService: FollowService | null = null
  private collectionService: CollectionService | null = null
  private castSessions: CastSessions | null = null
  private binExpiry: NodeJS.Timeout | null = null
  private offlineSweep: NodeJS.Timeout | null = null
  private youtube: Youtube | null = null
  private disposeMoveNotices: (() => void) | null = null
  private readyNotifier: ReadyNotifier | null = null
  private readySender: ReadySender | null = null
  private releaseProducer: ReleaseProducer | null = null
  private releaseSeeder: ReleaseSeeder | null = null
  /** The quiet window of the "ready to watch" grouping, held in memory: read each time a batch is armed. */
  private readyWindowMin = 10

  /** The event kinds a notification rule can be written on (`media-library/ready`). */
  protected override readonly eventKinds = MEDIA_LIBRARY_EVENTS

  /** The per-install playback-link signing secret is a credential kept in the keychain (D1147). */
  protected override readonly secretStatePaths = [
    LINK_SECRET_KEY,
    TITLE_SECRET_KEY,
    // Each person's Google sign-in for YouTube in Media (D1351).
    ...YOUTUBE_ACCOUNT_SECRET_PATHS,
  ]

  constructor() {
    super({})
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['media-library', YOUTUBE_SETTINGS_CAP]
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    // YouTube keeps its own form, under its own capability (D1351).
    if (cap === YOUTUBE_SETTINGS_CAP) return YOUTUBE_CLUSTER_SCHEMA
    return cap === 'media-library' ? MEDIA_LIBRARY_CLUSTER_SCHEMA : null
  }

  protected readSettings(): Promise<MediaLibrarySettings> {
    return this.clusterSettings(SETTINGS_CAP, MediaLibrarySettingsSchema).get()
  }

  /** An interval picked from a list arrives as text; it is stored as the number it is. */
  override async updateScopedSettings(
    scope: ScopedSettingsScope,
    cap: string,
    patch: Record<string, unknown>,
    nodeId?: string,
  ): Promise<void> {
    await super.updateScopedSettings(scope, cap, storedIntervals(patch), nodeId)
  }

  /** The form as a list can show it: each interval as the text of its option. */
  override async getScopedSettings(
    scope: ScopedSettingsScope,
    cap: string,
    nodeId?: string,
  ): Promise<ConfigUISchemaWithValues | null> {
    const form = await super.getScopedSettings(scope, cap, nodeId)
    return form === null ? null : presentIntervals(form)
  }

  protected override async onScopedSettingsChanged(
    _scope: ScopedSettingsScope,
    cap: string,
  ): Promise<void> {
    // The YouTube form is read at each use: nothing of the library is rescanned for it.
    if (cap === YOUTUBE_SETTINGS_CAP) return
    const settings = await this.readSettings()
    this.trickplayOn = settings.trickplay
    this.markersOn = settings.markers
    this.analysis = settings
    this.readyWindowMin = settings.readyGroupWindowMin
    this.scans?.schedule(settings.rescanMinutes)
    this.scans?.start('settings')
  }

  protected async onInitialize(): Promise<AddonInitResult<typeof mediaLibraryActions>> {
    const { ctx } = this
    const logger = ctx.logger
    const db = settingsStoreDb(ctx.api.settingsStore)
    const records = ctx.records
    if (records === undefined) throw new Error('media-library: ctx.records is required')
    await records.declare({
      ...mediaLibraryRecordKinds,
      ...readyRecordKinds,
      ...releaseRecordKinds,
    })
    const auditKind = records.kind(mediaLibraryRecordKinds.audit)
    const audit = createAuditWriter({ kind: auditKind, logger, now: () => Date.now() })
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
        ...(resolveSources(settings).videoRoots ?? []),
        settings.seriesPathTo || settings.seriesPathFrom,
        settings.moviesPathTo || settings.moviesPathFrom,
      ].filter((root) => root !== '')
    }

    const initial = await this.readSettings()
    this.trickplayOn = initial.trickplay
    this.markersOn = initial.markers
    this.analysis = initial
    this.readyWindowMin = initial.readyGroupWindowMin
    const gate = new AnalysisGate({
      now: () => Date.now(),
      settings: () => this.analysis,
      logger,
    })
    const trickplay = new TrickplayService({
      cacheDir: join(ctx.dataDir, TRICKPLAY_CACHE_DIR),
      generate: createFfmpegTrickplayGenerator(ffmpeg),
      enabled: () => this.trickplayOn,
      gate,
      inRoots: async (path) => (await resolveServable(path, await roots())) !== null,
      logger,
      now: () => Date.now(),
      audit,
    })
    const markerStore = new MarkerStore(db, logger)
    const markers = new MarkerService({
      store: markerStore,
      detectors: [
        createAudioMarkerDetector({ read: createFfmpegAudioReader(ffmpeg), logger }),
        // After the audio: fills the ending only where the audio found none.
        createVideoCreditsDetector({ read: createFfmpegVideoReader(ffmpeg), logger }),
      ],
      enabled: () => this.markersOn,
      gate,
      inRoots: async (path) => (await resolveServable(path, await roots())) !== null,
      logger,
      now: () => Date.now(),
      audit,
    })
    this.trickplayService = trickplay
    this.markerService = markers
    const store = new LibraryStore(
      db,
      logger,
      () => serverLanguage.current(),
      undefined,
      undefined,
      trickplay,
      markerStore,
    )
    await store.init()
    // One TMDB caller per token, shared by the metadata scan and the streaming search: one pacing.
    const personNames = createPersonNames(db)
    const tmdbClients = new Map<string, TmdbClient>()
    const tmdbFor = (token: string): TmdbClient => {
      const known = tmdbClients.get(token)
      if (known !== undefined) return known
      const made = createTmdbClient({ fetch: httpRemoteFetch, token })
      tmdbClients.set(token, made)
      return made
    }
    const ready = new ReadyNotifier({
      logger,
      bus: ctx.eventBus,
      subjectOf: async (file) => follows.followedSubject(file),
      windowMin: () => this.readyWindowMin,
      after: (fn, ms) => {
        const timer = setTimeout(fn, ms)
        timer.unref()
        return () => clearTimeout(timer)
      },
    })
    this.readyNotifier = ready
    const matchGate = new MatchGate()
    const sourcesNow = async () => resolveSources(await this.readSettings())
    const scanDeps: ScanDeps = {
      matchGate,
      db,
      logger,
      audit,
      onFilesExpected: (files) => notifications.expect(files),
      onFilesAppeared: (files) => {
        void ready.note(files)
        void notifications.note(files)
      },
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
          people: personNames,
          logger,
          fetch: httpRemoteFetch,
          client: tmdbFor(token),
          token,
          language: tmdbLanguageOf(language),
        }),
      createTvdb: (apiKey) => createTvdbProvider({ fetch: httpRemoteFetch, apiKey }),
      createOmdb: (apiKey) => createOmdbProvider({ fetch: httpRemoteFetch, apiKey }),
      createFanart: (apiKey) => createFanartProvider({ fetch: httpRemoteFetch, apiKey }),
      createAnilist: () => createAnilistProvider({ fetch: httpRemoteFetch }),
      now: () => Date.now(),
    }
    const { scans, health } = createWatchedScans({
      scan: scanDeps,
      sources: sourcesNow,
      folders: {
        look: lookAtFolder,
        filled: this.state<FilledFolders>(
          FILLED_FOLDERS_KEY,
          FilledFoldersSchema,
          NO_FILLED_FOLDERS,
        ),
      },
      afterScan: async ({ inserted }) => {
        // New in this scan = urgent; everything else the sweep finds waits for the night window.
        const fresh = inserted
        await markers.sweepFrom(
          () => store.markerSeasons(),
          (season) =>
            season.episodes.some((episode) => fresh.has(episode.itemId)) ? 'urgent' : 'backlog',
        )
        if (!this.trickplayOn) return
        for (const source of await store.trickplaySources())
          await trickplay.request(
            source,
            trickplayBaseOf(source.itemId),
            fresh.has(source.itemId) ? 'urgent' : 'backlog',
          )
      },
    })
    this.scans = scans

    const streaming = new StreamingSearch({
      config: async () => {
        const settings = await this.readSettings()
        return {
          token: resolveSources(settings).tmdbToken ?? '',
          ...resolveStreaming(settings),
        }
      },
      client: (token, language) => tmdbFor(token).withLanguage(language),
      library: () => store.tmdbIds(),
      defaultLanguage: () => serverLanguage.current(),
      logger,
      now: () => Date.now(),
    })

    const householdTmdb = async (): Promise<MetadataProvider | null> => {
      const settings = await this.readSettings()
      const token = resolveSources(settings).tmdbToken ?? ''
      if (token === '') return null
      await serverLanguage.refresh()
      return createHouseholdTmdb({
        token,
        region: settings.streamingRegion,
        language: serverLanguage.current(),
        fetch: httpRemoteFetch,
        client: tmdbFor(token),
      })
    }

    const tmdbClient = async (): Promise<TmdbClient | null> => {
      const token = resolveSources(await this.readSettings()).tmdbToken ?? ''
      if (token === '') return null
      await serverLanguage.refresh()
      return tmdbFor(token).withLanguage(tmdbLanguageOf(serverLanguage.current()))
    }

    // The household's followed series: a TMDB catalog of aired episodes, refreshed daily on the backlog lane.
    const seriesRoots = async (): Promise<readonly string[]> => {
      const settings = await this.readSettings()
      const sources = resolveSources(settings)
      const videos = new Set(sources.videoRoots ?? [])
      return [
        settings.seriesPathTo || settings.seriesPathFrom,
        ...sources.folderRoots.filter((root) => !videos.has(root)),
      ].filter((root) => root !== '')
    }
    const movieRoots = async (): Promise<readonly string[]> =>
      movieRootsOf(resolveSources(await this.readSettings()))
    const follows = new FollowService({
      db,
      logger,
      audit,
      now: () => Date.now(),
      tmdb: householdTmdb,
      otherNumberings: async () => {
        const { tvdbApiKey = '' } = await sourcesNow()
        return [
          ...(tvdbApiKey === ''
            ? []
            : [createTvdbProvider({ fetch: httpRemoteFetch, apiKey: tvdbApiKey })]),
          createTvmazeProvider({ fetch: httpRemoteFetch }),
        ]
      },
      seriesRoots,
      movieRoots,
      tmdbClient,
      libraryRoots: roots,
      rescan: () => scans.start('manual'),
      gate,
    })
    this.followService = follows
    follows.start()
    const matches = new MatchService({
      scan: scanDeps,
      gate: matchGate,
      sources: sourcesNow,
      store,
      follows,
      tmdb: householdTmdb,
      tmdbClient,
      audit,
    })

    const seasonCovers = new SeasonCoverService({
      db,
      store,
      tmdbClient,
      fanart: async () => {
        const key = resolveSources(await this.readSettings()).fanartApiKey ?? ''
        return key === '' ? null : createFanartProvider({ fetch: httpRemoteFetch, apiKey: key })
      },
      audit,
      now: () => Date.now(),
    })
    store.attachCoverPreviews(seasonCovers)

    const collections = new CollectionService({
      follows,
      tmdb: householdTmdb,
      seesOf: (userId) => store.titleRuleFor(userId),
      watchedBy: async (userId) =>
        new Set(
          (await store.progressOf(userId)).flatMap((row) => (row.watched ? [row.itemId] : [])),
        ),
      logger,
      now: () => Date.now(),
      gate,
      audit,
    })
    this.collectionService = collections
    collections.start()

    const imageDeps: ImagePlaneDeps = {
      source: (itemId, which, userId) => store.imageSource(userId, itemId, which),
      arrSource: async (sourceId) => posterArrSourceOf(await this.readSettings(), sourceId),
      cacheDir: join(ctx.dataDir, IMG_CACHE_DIR),
      fetchImage: httpImageFetch,
      fetchRemote: httpRemoteFetch,
      roots,
      grabFrame: createFfmpegFrameGrabber(ffmpeg),
      logger,
    }
    const loadImage = createImageLoader(imageDeps)
    const people: PeopleReads = {
      accounts: () => ctx.api.userManagement.listUsers.query(),
      features: async () => {
        const [catalog, overrides] = await Promise.all([
          ctx.api.permissions.getCatalog.query(),
          ctx.api.permissions.getRoleOverrides.query(),
        ])
        return { catalog: catalog.entries, roleOverrides: overrides.viewer }
      },
    }
    const notifications = createMediaNotifications({
      records,
      store,
      follows,
      collections,
      health,
      loadPoster: async (itemId) => {
        const image = await loadImage(itemId, 'poster', await store.posterSources(itemId))
        return image === null ? null : { bytes: image.bytes, mime: image.contentType }
      },
      peerBytes: ctx.peerBytes,
      artifacts: ctx.api.artifacts,
      targetsApi: ctx.api,
      people,
      notificationSend: ctx.api.notificationSend,
      titleSecret: createLinkSecret(
        this.state<string>(TITLE_SECRET_KEY, z.string(), ''),
        (message) => logger.warn(message),
        'the key of the titles in notification rules',
      ),
      language: () => localeOf(serverLanguage.current()),
      windowMin: () => this.readyWindowMin,
      logger,
      now: () => Date.now(),
    })
    this.readySender = notifications.sender
    notifications.sender.start()
    this.releaseProducer = notifications.releases
    notifications.releases.start()
    this.releaseSeeder = notifications.seeder
    notifications.seeder.start()

    const subtitleStore = new OnlineSubtitleStore(join(ctx.dataDir, ONLINE_SUBTITLES_DIR))
    store.attachOnlineSubtitles(subtitleStore)
    // Read once: the key belongs to the build, not to the settings.
    const subtitlesKey = readOpenSubtitlesKey(
      join(__dirname, '..', 'dist', 'app-keys.json'),
      logger,
    )
    const subtitles = createSubtitleService({
      lookup: (userId, itemId) => store.subtitleLookup(userId, itemId),
      client: createOpenSubtitlesClient({
        fetch: httpRemoteFetch,
        apiKey: subtitlesKey,
        account: async () => resolveOpenSubtitlesAccount(await this.readSettings()),
        version: packageVersionOf(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')),
        logger,
        now: () => Date.now(),
      }),
      store: subtitleStore,
      configured: subtitlesKey !== null,
      logger,
    })

    const plexImports = new PlexImportController(logger, () => Date.now(), audit)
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

    // Follow what Sonarr and Radarr monitor. It only READS the apps, so the connection (URL and key) is
    // enough: the source switch may be off.
    const arrFollowImports = new ArrFollowImportController(logger, () => Date.now(), audit)
    const startArrFollowImport = async (
      mode: 'preview' | 'run',
      only?: ArrFollowKind,
    ): Promise<ArrFollowStartAnswer> => {
      const sources = resolveSources(await this.readSettings())
      return startArrFollow(arrFollowImports, mode, only, {
        series: sources.seriesConnection ?? null,
        movies: sources.moviesConnection ?? null,
        get: httpArrFetch,
        follows,
        folderPins: {
          held: () =>
            loadSourceFolderPins(db, 'arr', (m) => logger.warn(`dropped a folder pin: ${m}`)),
          write: (writes) => writeFolderPins(db, 'arr', writes, Date.now()),
          remove: (paths) => removeFolderPins(db, 'arr', paths),
        },
        logger,
        now: () => Date.now(),
      })
    }

    const arrImports = new ArrImportController(logger, () => Date.now(), audit)
    const startArr = async (
      mode: 'preview' | 'run',
    ): Promise<{
      started: boolean
      message: string
      refused: 'arr-source-on' | 'already-running' | null
    }> => {
      const on = arrSourcesOn(resolveSources(await this.readSettings()))
      const result = arrImports.start(mode, on, {
        store,
        db,
        logger,
        now: () => Date.now(),
        trickplayDir: join(ctx.dataDir, TRICKPLAY_CACHE_DIR),
        onlineSubtitlesDir: join(ctx.dataDir, ONLINE_SUBTITLES_DIR),
        gate: matchGate,
      })
      if (result.started)
        return {
          started: true,
          message: `Sonarr/Radarr ${mode === 'run' ? 'import' : 'preview'} started: read the report with arrImportStatus`,
          refused: null,
        }
      return {
        started: false,
        refused: result.reason,
        message:
          result.reason === 'arr-source-on'
            ? `Switch off the ${result.sources.join(' and ')} source (or clear its URL and key) and rescan first: the import only runs once the source is off`
            : 'A Sonarr/Radarr import is already running',
      }
    }

    const activity = new FileActivity(() => Date.now())
    const linkSecretState = this.state<string>(LINK_SECRET_KEY, z.string(), '')
    const linkSecret = createLinkSecret(linkSecretState, (message) => logger.warn(message))
    // Every media plane serves one person who may use Media, and asks the store what they may see.
    const mayUseMedia = createLinkMakers(people, () => Date.now())
    const access = { ruleFor: (userId: string) => store.ruleFor(userId), mayUseMedia, logger }
    const fileHandler = createFilePlaneHandler({
      lookup: async (itemId, userId) => (await store.playableFile(userId, itemId))?.path ?? null,
      becameHidden: noLongerServed({
        mayUseMedia,
        becameHidden: (itemId, userId) => store.becameHidden(userId, itemId),
      }),
      roots,
      logger,
      onStream: () => gate.notePlayback(),
      onSending: (itemId) => activity.hold(itemId),
    })
    const subtitleHandler = createSubtitlePlaneHandler({
      sidecars: (itemId, userId) => store.subtitleSidecars(userId, itemId),
      roots: async () => [...(await roots()), subtitleStore.dir],
      logger,
    })
    await ctx.dataPlane?.serve({
      prefix: FILE_PLANE_PREFIX,
      access: 'viewer',
      handler: forPerson(access, fileHandler),
    })
    await ctx.dataPlane?.serve({
      prefix: SUBTITLE_PLANE_PREFIX,
      access: 'viewer',
      handler: forPerson(access, subtitleHandler),
    })
    // PUBLIC on purpose: the HMAC in the link is the authority, so a `<video>` that cannot send a
    // credential (cross-origin web, D707) can still play. It delegates to the two handlers above (D1147).
    await ctx.dataPlane?.serve({
      prefix: LINK_PLANE_PREFIX,
      access: 'public',
      handler: createLinkPlaneHandler({
        secret: linkSecret,
        now: () => Date.now(),
        makerIsActive: mayUseMedia,
        file: fileHandler,
        subtitle: subtitleHandler,
        ...access,
      }),
    })
    await ctx.dataPlane?.serve({
      prefix: TRICKPLAY_PLANE_PREFIX,
      access: 'viewer',
      handler: forPerson(
        access,
        createTrickplayPlaneHandler({
          source: (itemId, userId) => store.trickplaySource(userId, itemId),
          cache: trickplay,
          roots,
          logger,
        }),
      ),
    })
    await ctx.dataPlane?.serve({
      prefix: IMG_PLANE_PREFIX,
      access: 'viewer',
      handler: forPerson(access, createImagePlaneHandler(imageDeps, loadImage)),
    })

    const files = createMediaFiles({
      db,
      logger,
      audit,
      now: () => Date.now(),
      roots,
      keepDays: async () => (await this.readSettings()).binKeepDays,
      setKeepDays: async (binKeepDays) => {
        await this.clusterSettings(SETTINGS_CAP, MediaLibrarySettingsSchema).patch({ binKeepDays })
      },
      isScanning: () => scans.status().running,
      rescan: () => scans.start('manual'),
      activity,
      disk: binDisk,
      relocation: relocationDisk,
      holdScans: () => scans.hold(),
      wait: (ms) => sleep(ms, undefined, { ref: false }),
      item: (userId, itemId) => store.itemRow(userId, itemId),
      follows,
      users: async () => ctx.api.userManagement.listUsers.query(),
      sources: async () => resolveSources(await this.readSettings()),
      tellMoveEnded: createMoveEndedTeller({
        door: ctx.api.notificationSend,
        language: () => localeOf(serverLanguage.current()),
        logger,
      }),
    })
    this.disposeMoveNotices = files.dispose
    // Before the first scan and before any request: a stop may have interrupted a move.
    await files.recover().catch((error: unknown) => {
      logger.error('the bin could not be checked at start', { meta: { error: String(error) } })
    })
    const expireBin = (): void => {
      files.expire().catch((error: unknown) => {
        logger.warn('expired files of the bin not deleted', { meta: { error: String(error) } })
      })
    }
    this.binExpiry = setInterval(expireBin, BIN_EXPIRY_EVERY_MS)
    this.binExpiry.unref()
    expireBin()

    const settings = await this.readSettings()
    scans.schedule(settings.rescanMinutes)
    scans.start('boot')

    const itemBlocks = createItemBlockHandlers(
      store,
      async () => ctx.api.userManagement.listUsers.query(),
      () => serverLanguage.current(),
    )

    const apps: IAppSourceProvider = {
      listApps: async () => {
        // dist/media-library.addon.js → the package root is one level up.
        return [buildApp(readAppEntry(join(__dirname, '..'), 'dist/rn-app', PLUGIN_HOST_API))]
      },
    }
    const addressRoles: IAddressRoleSourceProvider = {
      listAddressRoles: async () => buildAddressRoles(),
    }
    const auditSource: IAuditSourceProvider = {
      listAudit: (query) => listMediaAudit(auditKind, query),
    }
    const linkSigner = { secret: linkSecret, now: () => Date.now() }
    const castSessions = createCastSessions({
      source: createCastSource(store, linkSigner),
      receivers: createCastReceivers(ctx.api),
      hubAddresses: async () => ctx.api.localNetwork.getAddresses.query(),
      progress: createCastProgressSink(store),
      logger,
      now: () => Date.now(),
    })
    this.castSessions = castSessions
    const mediaStreams = createMediaStreams({
      file: (userId, itemId) => store.playableFile(userId, itemId),
      servable: async (path) => resolveServable(path, await roots()),
      stat: fileVersionOf,
      readIndex: readKeyframeIndex,
      subtitleFiles: async (userId, itemId) =>
        servableSubtitleFiles(await store.subtitleSidecars(userId, itemId), [
          ...(await roots()),
          subtitleStore.dir,
        ]),
      mayUseMedia,
      transcode: {
        start: (input) => ctx.api.mediaTranscode.start.mutate(input),
        renew: (input) => ctx.api.mediaTranscode.renew.mutate(input),
        close: (input) => ctx.api.mediaTranscode.close.mutate(input),
        limits: () => ctx.api.mediaTranscode.limits.query({}),
      },
      logger,
    })
    const offline = createMediaOffline({
      mayUseMedia,
      db,
      logger,
      now: () => Date.now(),
      file: (userId, itemId) => store.playableFile(userId, itemId),
      item: (userId, itemId) => store.itemRow(userId, itemId),
      refusal: (userId, itemId, parentId) => store.whyHeldRefused(userId, itemId, parentId),
      servable: async (path) => resolveServable(path, await roots()),
      stat: fileVersionOf,
      subtitleFiles: async (userId, itemId) =>
        servableSubtitleFiles(await store.subtitleSidecars(userId, itemId), [
          ...(await roots()),
          subtitleStore.dir,
        ]),
      cover: async (userId, itemId) => {
        const sources = await store.imageSource(userId, itemId, 'poster')
        const image = await loadImage(itemId, 'poster', sources)
        return image === null ? null : { bytes: image.bytes, contentType: image.contentType }
      },
      resume: async (userId, itemId) => {
        const progress = await store.getProgress(userId, itemId)
        return progress === null
          ? null
          : { positionMs: progress.positionMs, updatedAt: progress.updatedAt }
      },
      serverLanguage: () => serverLanguage.current(),
      converter: {
        make: (input) => ctx.api.mediaTranscode.makeOffline.mutate(input),
        jobs: (input) => ctx.api.mediaTranscode.offlineJobs.query(input),
        remove: (input) => ctx.api.mediaTranscode.removeOffline.mutate(input),
        limits: () => ctx.api.mediaTranscode.limits.query({}),
      },
      announce: () =>
        ctx.eventBus.emit({
          id: randomUUID(),
          timestamp: new Date(),
          source: { type: 'addon', id: ctx.id },
          category: EventCategory.MediaOfflineCopyChanged,
          data: {},
        }),
      dir: join(ctx.dataDir, OFFLINE_PACKAGES_DIR),
    })
    // PUBLIC on purpose: the ticket in the address is a bearer credential for one file, so a download
    // under way in the phone's own service needs no session (D1346).
    await ctx.dataPlane?.serve({
      prefix: OFFLINE_PLANE_PREFIX,
      access: 'public',
      handler: offline.plane({
        onSending: (itemId) => activity.hold(itemId),
      }),
    })
    const sweepOffline = (): void => {
      offline.sweep().catch((error: unknown) => {
        logger.warn('offline copies that are over were not deleted', {
          meta: { code: codeOf(error) },
        })
      })
    }
    this.offlineSweep = setInterval(sweepOffline, BIN_EXPIRY_EVERY_MS)
    this.offlineSweep.unref()
    sweepOffline()
    const youtube = createYoutube(
      youtubeWiring({
        api: ctx.api,
        db,
        logger,
        settings: () => this.clusterSettings(YOUTUBE_SETTINGS_CAP, YoutubeSettingsSchema).get(),
        videoRoots: async () => resolveSources(await this.readSettings()).videoRoots ?? [],
        accountsState: this.state(YOUTUBE_ACCOUNTS_KEY, StoredAccountsSchema, []),
        ageLimitOf: (userId) => store.ageLimits.of(userId),
        mayUseMedia,
        hasHiddenAlbum: (userId, name) => store.hasHiddenAlbum(userId, name),
      }),
    )
    await youtube.start()
    this.youtube = youtube
    logger.info('media-library initialized')
    return {
      providers: [
        {
          capability: mediaLibraryCapability,
          provider: withPlaybackSignal(
            {
              ...createMediaLibraryProvider(
                store,
                scans,
                streaming,
                subtitles,
                follows,
                collections,
                {
                  secret: linkSecret,
                  now: () => Date.now(),
                },
                async () => ctx.api.userManagement.listUsers.query(),
                audit,
              ),
              ...createMatchProvider(matches),
              ...createSeasonCoverProvider(seasonCovers),
              ...files.provider,
              ...withConversions(mediaStreams, activity),
              ...offline.provider,
            },
            () => gate.notePlayback(),
          ),
        },
        { capability: mediaCastCapability, provider: createMediaCastProvider(castSessions) },
        { capability: mediaYoutubeCapability, provider: youtube.provider },
        {
          capability: addonRoutesCapability,
          provider: buildAddonRouteProvider(MEDIA_LIBRARY_ADDON_ID, youtube.routes),
        },
        { capability: auditSourceCapability, provider: auditSource },
        {
          capability: notificationAudienceCapability,
          provider: createAudienceProvider({ store, follows, logger }),
        },
        { capability: notificationSourceCapability, provider: notifications.source },
        { capability: notificationAnswersCapability, provider: notifications.answers },
        { capability: appSourceCapability, provider: apps },
        { capability: addressRoleSourceCapability, provider: addressRoles },
      ],
      customActions: mediaLibraryActions,
      actionHandlers: {
        listItemBlocks: async () => itemBlocks.listItemBlocks(),
        listBlockableUsers: async () => itemBlocks.listBlockableUsers(),
        setItemBlocks: async (input) =>
          audited(
            audit,
            {
              action: 'item-blocks',
              subject: { kind: 'item', id: input.itemId },
              detail: { blockedUsers: input.userIds.length },
            },
            () => itemBlocks.setItemBlocks(input),
          ),
        plexImportPreview: async () => startPlex('preview'),
        plexImportRun: async () => startPlex('run'),
        plexImportStatus: async () => plexImports.status(),
        youtubeCheckKey: async () => youtubeCheckAnswer(await youtube.checkKey()),
        arrImportPreview: async () => startArr('preview'),
        arrImportRun: async () => startArr('run'),
        arrImportStatus: async () => arrImports.status(),
        arrFollowImportPreview: async ({ kind }) => startArrFollowImport('preview', kind),
        arrFollowImportRun: async ({ kind }) => startArrFollowImport('run', kind),
        arrFollowImportStatus: async () => arrFollowImports.status(),
        ...createPinActions({ db, audit, gate: matchGate, logger }),
      },
    }
  }

  protected override async onShutdown(): Promise<void> {
    if (this.binExpiry !== null) clearInterval(this.binExpiry)
    this.binExpiry = null
    if (this.offlineSweep !== null) clearInterval(this.offlineSweep)
    this.offlineSweep = null
    this.disposeMoveNotices?.()
    this.disposeMoveNotices = null
    this.youtube?.stop()
    this.youtube = null
    this.castSessions?.dispose()
    this.castSessions = null
    this.scans?.stop()
    this.scans = null
    this.trickplayService?.dispose()
    this.markerService?.dispose()
    this.collectionService?.dispose()
    this.collectionService = null
    this.followService?.dispose()
    this.followService = null
    this.readyNotifier?.dispose()
    this.readyNotifier = null
    this.readySender?.stop()
    this.readySender = null
    this.releaseProducer?.stop()
    this.releaseProducer = null
    this.releaseSeeder?.stop()
    this.releaseSeeder = null
    this.trickplayService = null
    this.markerService = null
  }
}

export { mediaLibraryActions as customActions } from './custom-actions.js'

export default MediaLibraryAddon
