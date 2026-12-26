/**
 * media-transcode — a library film for a player that cannot take the file as it is: the picture is
 * copied, the sound copied or converted, and the result served as a segmented playlist (D1261).
 * Nothing survives a restart, on purpose: the folder of the last run is emptied before serving.
 */
import { mkdir } from 'node:fs/promises'
import {
  type AddonInitResult,
  BaseAddon,
  type ConfigUISchema,
  errMsg,
  type IMediaTranscodeProvider,
  mediaTranscodeCapability,
  nodePin,
  type ScopedSettingsScope,
} from '@dominevo/types'
import { emptyChosenFolder, emptyDataFolder } from './clean-up.js'
import { type CameraLoad, DetectionGuard } from './detection-guard.js'
import { readDiskSpace } from './disk-budget.js'
import { placesOfThisHub } from './hub-id.js'
import { readFilm } from './runner.js'
import { StreamSessions } from './sessions.js'
import {
  assertMaxConversions,
  assertTempFolder,
  CONVERSION_CLUSTER_SCHEMA,
  type ConversionSettings,
  ConversionSettingsSchema,
  dataSessionsFolder,
  type Places,
  PlacesSchema,
  sessionsFolderOf,
  SETTINGS_CAP,
} from './settings.js'
import { createStreamPlaneHandler, HUB_PLANE_BASE, STREAM_PLANE_PREFIX } from './stream-plane.js'

const PLACES_KEY = 'places'

export class MediaTranscodeAddon extends BaseAddon<Record<string, never>> {
  private sessions: StreamSessions | null = null
  private guard: DetectionGuard | null = null
  /** Held in memory: a start does not wait for the settings. */
  private settings: ConversionSettings = ConversionSettingsSchema.parse({})
  private places: Places = { hubId: '', dataDir: '', chosen: [] }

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
    assertMaxConversions(patch['maxConversions'])
    await super.updateScopedSettings(scope, cap, patch, nodeId)
  }

  protected override async onScopedSettingsChanged(): Promise<void> {
    await this.readSettings()
    // The streams of the folder used until now are still there: it is emptied at the next start.
    await this.remember(this.places.chosen)
  }

  private async readSettings(): Promise<void> {
    this.settings = await this.clusterSettings(SETTINGS_CAP, ConversionSettingsSchema).get()
  }

  /** Keep which chosen folders may hold files: the ones named, and the one in use. */
  private async remember(before: readonly string[]): Promise<void> {
    const now = this.settings.tempFolder.trim()
    const chosen = [...new Set([...before, ...(now === '' ? [] : [now])])]
    this.places = { ...this.places, chosen }
    try {
      await this.state<Places | null>(PLACES_KEY, PlacesSchema.nullable(), null).set(this.places)
    } catch (error) {
      this.ctx.logger.warn('the folders to empty at the next start could not be saved', {
        meta: { chosen, error: errMsg(error) },
      })
    }
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    const { ctx } = this
    const { logger } = ctx
    await this.readSettings()
    const stored = await this.state(PLACES_KEY, PlacesSchema.nullable(), null).get()
    this.places = await placesOfThisHub(stored, ctx.dataDir, logger)
    const ffmpegPath = await ctx.deps.ensureFfmpeg()

    await emptyDataFolder(dataSessionsFolder(ctx.dataDir), logger)
    const left: string[] = []
    const inUse = this.settings.tempFolder.trim()
    for (const chosen of new Set([...this.places.chosen, ...(inUse === '' ? [] : [inUse])]))
      if (!(await emptyChosenFolder(chosen, this.places.hubId, logger))) left.push(chosen)
    await this.remember(left)

    const now = (): number => Date.now()
    const guard: DetectionGuard = new DetectionGuard({
      read: () => this.detectionLoad(),
      running: () => sessions.running,
      enabled: () => this.settings.enabled,
      stopNewest: (detail) => sessions.stopNewest(detail),
      logger,
      now,
    })
    const sessions = new StreamSessions({
      source: (input) => ctx.api.mediaLibrary.conversionSource.query(input),
      read: (job, signal) => readFilm({ ffmpegPath }, job, signal),
      enabled: () => this.settings.enabled,
      maxConversions: () => this.settings.maxConversions,
      detectionBusy: () => guard.holding,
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
      now,
    })
    this.sessions = sessions
    this.guard = guard
    guard.start()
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
    this.guard?.stop()
    this.guard = null
    await this.sessions?.shutdown()
    this.sessions = null
  }

  /** The cameras whose detection runs on THIS node: that of another one is not slowed from here. */
  private async detectionLoad(): Promise<readonly CameraLoad[]> {
    const cameras = await this.ctx.api.pipelineRunner.getAllCameraMetrics.query(
      undefined,
      nodePin(this.ctx.kernel.localNodeId ?? 'hub'),
    )
    return cameras.map(({ deviceId, phase, droppedFrames, inference }) => {
      if (inference === undefined)
        throw new Error('the pipeline on this node is too old to report its inferences')
      const { answered, answeredMs, unanswered } = inference
      return {
        ...{ deviceId, active: phase === 'active', answered, answeredMs, unanswered },
        dropped: droppedFrames,
      }
    })
  }

  private folder(): string {
    return sessionsFolderOf(this.settings, this.ctx.dataDir, this.places.hubId)
  }
}

export default MediaTranscodeAddon
