/**
 * media-transcode — a library film for a player that cannot take the file as it is: the picture is
 * copied, the sound copied or converted, and the result served as a segmented playlist (D1261).
 * Nothing survives a restart, on purpose: the folder of the last run is emptied before serving.
 */
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import {
  type AddonInitResult,
  BaseAddon,
  type ConfigUISchema,
  errMsg,
  type IMediaTranscodeProvider,
  mediaTranscodeCapability,
  type ScopedSettingsScope,
} from '@dominevo/types'
import { emptyLastRun } from './clean-up.js'
import { readDiskSpace } from './disk-budget.js'
import { readFilm } from './runner.js'
import { StreamSessions } from './sessions.js'
import {
  assertTempFolder,
  CONVERSION_CLUSTER_SCHEMA,
  type ConversionSettings,
  ConversionSettingsSchema,
  type Places,
  PlacesSchema,
  sessionsFolderOf,
  SETTINGS_CAP,
} from './settings.js'
import { createStreamPlaneHandler, HUB_PLANE_BASE, STREAM_PLANE_PREFIX } from './stream-plane.js'

const PLACES_KEY = 'places'

export class MediaTranscodeAddon extends BaseAddon<Record<string, never>> {
  private sessions: StreamSessions | null = null
  /** Held in memory: a start does not wait for the settings. */
  private settings: ConversionSettings = ConversionSettingsSchema.parse({})
  private places: Places = { hubId: '', folders: [] }

  constructor() {
    super({})
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['media-transcode']
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    return cap === 'media-transcode' ? CONVERSION_CLUSTER_SCHEMA : null
  }

  override async updateScopedSettings(
    scope: ScopedSettingsScope,
    cap: string,
    patch: Record<string, unknown>,
    nodeId?: string,
  ): Promise<void> {
    assertTempFolder(patch['tempFolder'])
    await super.updateScopedSettings(scope, cap, patch, nodeId)
  }

  protected override async onScopedSettingsChanged(): Promise<void> {
    await this.readSettings()
    // The streams of the folder used until now are still there: it is emptied at the next start.
    const { folders } = this.places
    if (!folders.includes(this.folder())) await this.remember([...folders, this.folder()])
  }

  private async readSettings(): Promise<void> {
    this.settings = await this.clusterSettings(SETTINGS_CAP, ConversionSettingsSchema).get()
  }

  private async remember(folders: readonly string[]): Promise<void> {
    this.places = { ...this.places, folders: [...folders] }
    try {
      await this.state(PLACES_KEY, PlacesSchema, this.places).set(this.places)
    } catch (error) {
      this.ctx.logger.warn('the folders to empty at the next start could not be saved', {
        meta: { folders, error: errMsg(error) },
      })
    }
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    const { ctx } = this
    const { logger } = ctx
    await this.readSettings()
    const fresh: Places = { hubId: randomUUID(), folders: [] }
    this.places = await this.state(PLACES_KEY, PlacesSchema, fresh).get()
    const ffmpegPath = await ctx.deps.ensureFfmpeg()

    const own = sessionsFolderOf(ConversionSettingsSchema.parse({}), ctx.dataDir, this.places.hubId)
    const left = await emptyLastRun(new Set([own, this.folder(), ...this.places.folders]), logger)
    await this.remember([...new Set([...left, this.folder()])])

    const sessions = new StreamSessions({
      source: (input) => ctx.api.mediaLibrary.conversionSource.query(input),
      read: (job, signal) => readFilm({ ffmpegPath }, job, signal),
      enabled: () => this.settings.enabled,
      folder: () => this.folder(),
      space: async (dir) => {
        try {
          await mkdir(dir, { recursive: true })
        } catch {
          return null
        }
        return readDiskSpace(dir)
      },
      addressOf: (token) => `${HUB_PLANE_BASE}/${STREAM_PLANE_PREFIX}/${token}`,
      logger,
      now: () => Date.now(),
    })
    this.sessions = sessions
    const provider: IMediaTranscodeProvider = {
      start: (input) => sessions.start(input),
      renew: (input) => sessions.renew(input),
      close: (input) => sessions.close(input),
    }
    await ctx.dataPlane?.serve({
      prefix: STREAM_PLANE_PREFIX,
      access: 'public',
      handler: createStreamPlaneHandler({ sessions, logger }),
    })
    logger.info('media-transcode initialized')
    return {
      providers: [{ capability: mediaTranscodeCapability, provider }],
    }
  }

  protected override async onShutdown(): Promise<void> {
    await this.sessions?.shutdown()
    this.sessions = null
  }

  private folder(): string {
    return sessionsFolderOf(this.settings, this.ctx.dataDir, this.places.hubId)
  }
}

export default MediaTranscodeAddon
