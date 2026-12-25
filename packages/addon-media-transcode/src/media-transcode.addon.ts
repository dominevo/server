/**
 * media-transcode — a library film for a player that cannot take the file as it is: the picture is
 * copied, the sound copied or converted, and the result served as a segmented playlist (D1261).
 * Nothing survives a restart, on purpose: the folder of the last run is emptied before serving.
 */
import { mkdir, rm } from 'node:fs/promises'
import {
  type AddonInitResult,
  BaseAddon,
  type ConfigUISchema,
  errMsg,
  type IMediaTranscodeProvider,
  mediaTranscodeCapability,
} from '@dominevo/types'
import { readDiskSpace } from './disk-budget.js'
import { readFilm } from './runner.js'
import { StreamSessions } from './sessions.js'
import {
  CONVERSION_CLUSTER_SCHEMA,
  type ConversionSettings,
  ConversionSettingsSchema,
  sessionsFolderOf,
  SETTINGS_CAP,
} from './settings.js'
import { createStreamPlaneHandler, HUB_PLANE_BASE, STREAM_PLANE_PREFIX } from './stream-plane.js'

export class MediaTranscodeAddon extends BaseAddon<Record<string, never>> {
  private sessions: StreamSessions | null = null
  /** Held in memory: a start does not wait for the settings, and a failed read changes nothing. */
  private settings: ConversionSettings = ConversionSettingsSchema.parse({})

  constructor() {
    super({})
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return [SETTINGS_CAP]
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    return cap === SETTINGS_CAP ? CONVERSION_CLUSTER_SCHEMA : null
  }

  protected override async onScopedSettingsChanged(): Promise<void> {
    this.settings = await this.clusterSettings(SETTINGS_CAP, ConversionSettingsSchema).get()
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    const { ctx } = this
    const { logger } = ctx
    await this.onScopedSettingsChanged()
    const ffmpegPath = await ctx.deps.ensureFfmpeg()

    // The kernel kills the children of a dead runner, so nothing writes here any more.
    const own = sessionsFolderOf(ConversionSettingsSchema.parse({}), ctx.dataDir)
    for (const dir of new Set([own, this.folder()])) {
      try {
        await rm(dir, { recursive: true, force: true })
      } catch (error) {
        logger.warn('the temporary films of the last run could not be deleted', {
          meta: { dir, error: errMsg(error) },
        })
      }
    }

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
    return sessionsFolderOf(this.settings, this.ctx.dataDir)
  }
}

export default MediaTranscodeAddon
