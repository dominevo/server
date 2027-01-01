/**
 * media-transcode — a library film for a player that cannot take the file as it is: the picture is
 * copied, the sound copied or converted, and the result served as a segmented playlist (D1261).
 * Nothing survives a restart, on purpose: the folder of the last run is emptied before serving.
 */
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type AddonInitResult,
  BaseAddon,
  type ConfigUISchema,
  errMsg,
  EventCategory,
  type IMediaTranscodeProvider,
  type MediaStreamState,
  type MediaTranscodeStartResult,
  mediaTranscodeCapability,
  nodePin,
  type ScopedSettingsScope,
} from '@dominevo/types'
import { type CameraLoad, cameraLoadsOf } from '@dominevo/types/node'
import { emptyChosenFolder, emptyDataFolder } from './clean-up.js'
import { DetectionGuard } from './detection-guard.js'
import { readDiskSpace } from './disk-budget.js'
import { placesOfThisHub } from './hub-id.js'
import { createMaker } from './offline/maker.js'
import { OfflineQueue } from './offline/queue.js'
import { readFilm } from './runner.js'
import { StreamSessions } from './sessions.js'
import {
  assertMaxConversions,
  assertMaxEncodes,
  assertTempFolder,
  CONVERSION_CLUSTER_SCHEMA,
  type ConversionSettings,
  ConversionSettingsSchema,
  dataSessionsFolder,
  type Places,
  PlacesSchema,
  SETTINGS_CAP,
  sessionsFolderOf,
} from './settings.js'
import { createStreamPlaneHandler, HUB_PLANE_BASE, STREAM_PLANE_PREFIX } from './stream-plane.js'
import { extractSubtitles } from './subtitle-runner.js'

const PLACES_KEY = 'places'
/** Declared `never` in the manifest's `dataFolders`. */
const OFFLINE_FOLDER = 'offline'

/** What a start needs, in order: a failure names the one it stopped at. */
type ConverterStep = 'settings' | 'identity' | 'binary' | 'folders' | 'stream-plane'

interface ConverterFault {
  readonly step: ConverterStep
  readonly error: string
}

/** What a start is answered once the addon was shut down, as its sessions answered it. */
const SHUT_DOWN: MediaTranscodeStartResult = { ok: false, reason: 'conversion-off', slots: null }

/** The answer about a stream this converter does not hold. */
const NO_STREAM: MediaStreamState = { state: 'ended', endReason: null, waitingFor: null }

export class MediaTranscodeAddon extends BaseAddon<Record<string, never>> {
  private sessions: StreamSessions | null = null
  private guard: DetectionGuard | null = null
  private offline: OfflineQueue | null = null
  private offlineFault: string | null = null
  /** Held in memory: a start does not wait for the settings. */
  private settings: ConversionSettings = ConversionSettingsSchema.parse({})
  private places: Places = { hubId: '', dataDir: '', chosen: [] }
  /** Why no film is converted now; `null` when the converter is ready. */
  private fault: ConverterFault | null = null
  private preparing: Promise<void> | null = null
  private planeServed = false
  /** Shut down: nothing is prepared again, and a start is answered as switched off. */
  private stopped = false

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
    assertMaxEncodes(patch['maxEncodes'])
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
    const { logger } = this.ctx
    // Nothing here throws: this addon shares its process with the library, and a start that
    // failed would end that process for both. What could not be prepared is said, and tried
    // again when a film is asked for.
    await this.prepare()
    const provider: IMediaTranscodeProvider = {
      start: async (input) =>
        this.stopped ? SHUT_DOWN : (await this.readySessions()).start(input),
      renew: async (input) => this.sessions?.renew(input) ?? NO_STREAM,
      close: async (input) => this.sessions?.close(input) ?? NO_STREAM,
      limits: async () => {
        // Never a preparation: a film that plays as it is must not wait for a converter that is
        // not ready. Once it was prepared, the settings are the ones held here.
        if (this.sessions === null) throw new Error('the converter is not ready')
        const { maxEncodes, maxConversions } = this.settings
        // A smaller picture is one of the conversions: never more of them than those.
        return { maxEncodes: Math.min(maxEncodes, maxConversions) }
      },
      makeOffline: async (input) => (await this.readyQueue()).make(input),
      offlineJobs: async ({ jobIds }) => (await this.readyQueue()).states(jobIds),
      removeOffline: async ({ jobId }) => ({
        removed: await (await this.readyQueue()).remove(jobId),
      }),
    }
    if (this.fault === null) logger.info('media-transcode initialized')
    return {
      providers: [{ capability: mediaTranscodeCapability, provider }],
    }
  }

  /** The sessions, preparing once more when the last attempt failed; throws the reason when it fails again. */
  private async readySessions(): Promise<StreamSessions> {
    if (this.sessions === null || this.fault !== null) await this.prepare()
    if (this.sessions === null || this.fault !== null) {
      const fault = this.fault
      throw new Error(
        fault === null
          ? 'the converter is not ready'
          : `the converter is not ready (${fault.step}): ${fault.error}`,
      )
    }
    return this.sessions
  }

  private async readyQueue(): Promise<OfflineQueue> {
    await this.readySessions()
    await this.startOffline()
    if (this.offline === null) throw new Error('the converter is not ready')
    if (this.offlineFault !== null)
      throw new Error(`offline copies are unavailable (${this.offlineFault})`)
    return this.offline
  }

  /** On its own: offline copies that cannot start never cost the films being watched. */
  private async startOffline(): Promise<void> {
    try {
      await this.offline?.start()
      this.offlineFault = null
    } catch (error) {
      const reason =
        error instanceof Error && 'code' in error ? String(error.code) : 'unreadable-queue'
      if (this.offlineFault === null)
        this.ctx.logger.error('offline copies are unavailable', { meta: { reason } })
      this.offlineFault = reason
    }
  }

  /** One preparation at a time: a second caller waits for the one in flight. */
  private prepare(): Promise<void> {
    this.preparing ??= this.prepareOnce().finally(() => {
      this.preparing = null
    })
    return this.preparing
  }

  private async prepareOnce(): Promise<void> {
    const { logger } = this.ctx
    let step: ConverterStep = 'settings'
    try {
      if (this.sessions === null) {
        await this.readSettings()
        step = 'identity'
        const stored = await this.state(PLACES_KEY, PlacesSchema.nullable(), null).get()
        this.places = await placesOfThisHub(stored, this.ctx.dataDir, logger)
        step = 'binary'
        const ffmpegPath = await this.ctx.deps.ensureFfmpeg()
        step = 'folders'
        await this.emptyFolders()
        this.openSessions(ffmpegPath)
      }
      await this.startOffline()
      step = 'stream-plane'
      await this.servePlane()
      if (this.fault !== null) logger.info('media-transcode is ready again')
      this.fault = null
    } catch (error) {
      this.fault = { step, error: errMsg(error) }
      logger.error('media-transcode started degraded: no film is converted until this is fixed', {
        meta: { step, error: this.fault.error },
      })
    }
  }

  private async emptyFolders(): Promise<void> {
    const { ctx } = this
    const { logger } = ctx
    await emptyDataFolder(dataSessionsFolder(ctx.dataDir), logger)
    const left: string[] = []
    const inUse = this.settings.tempFolder.trim()
    for (const chosen of new Set([...this.places.chosen, ...(inUse === '' ? [] : [inUse])]))
      if (!(await emptyChosenFolder(chosen, this.places.hubId, logger))) left.push(chosen)
    await this.remember(left)
  }

  /** The sessions and the guard that watches the cameras for them. Touches no file and no network. */
  private openSessions(ffmpegPath: string): void {
    const { ctx } = this
    const { logger } = ctx
    const now = (): number => Date.now()
    const guard: DetectionGuard = new DetectionGuard({
      read: () => this.detectionLoad(),
      // A file being made loads the node as a stream does: it is never read as the normal.
      running: () => sessions.running + (offline.working ? 1 : 0),
      // The offline child alone loading the node: it is held, and no film waits for that.
      backgroundWorking: () => offline.working && sessions.running === 0,
      enabled: () => this.settings.enabled,
      stopNewest: (detail) => sessions.stopNewest(detail),
      logger,
      now,
    })
    const sessions = new StreamSessions({
      source: (input) => ctx.api.mediaLibrary.conversionSource.query(input),
      read: (job, signal) => readFilm({ ffmpegPath }, job, signal),
      readSubtitles: (job, signal) => extractSubtitles({ ffmpegPath }, job, signal),
      enabled: () => this.settings.enabled,
      maxConversions: () => this.settings.maxConversions,
      maxEncodes: () => this.settings.maxEncodes,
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
    const offline: OfflineQueue = new OfflineQueue({
      dir: join(ctx.dataDir, OFFLINE_FOLDER),
      source: (input) => ctx.api.mediaLibrary.conversionSource.query(input),
      make: createMaker({ ffmpegPath }),
      space: readDiskSpace,
      enabled: () => this.settings.enabled,
      mustWait: () => sessions.running > 0 || guard.holdingBackground,
      announce: () => this.announceCopy(),
      logger,
      now,
    })
    this.offline = offline
    this.sessions = sessions
    this.guard = guard
    guard.start()
  }

  private announceCopy(): void {
    this.ctx.eventBus.emit({
      id: randomUUID(),
      timestamp: new Date(),
      source: { type: 'addon', id: this.ctx.id },
      category: EventCategory.MediaOfflineCopyChanged,
      data: {},
    })
  }

  /** The address the streams are read at. Served once, and only after the folders were emptied. */
  private async servePlane(): Promise<void> {
    const { sessions } = this
    if (this.planeServed || sessions === null) return
    await this.ctx.dataPlane?.serve({
      prefix: STREAM_PLANE_PREFIX,
      access: 'public',
      handler: createStreamPlaneHandler({ sessions, logger: this.ctx.logger }),
    })
    this.planeServed = true
  }

  protected override async onShutdown(): Promise<void> {
    this.stopped = true
    this.guard?.stop()
    this.guard = null
    await Promise.all([this.offline?.shutdown(), this.sessions?.shutdown()])
    this.offline = null
    this.sessions = null
    this.planeServed = false
  }

  /** The cameras whose detection runs on THIS node: that of another one is not slowed from here. */
  private async detectionLoad(): Promise<readonly CameraLoad[]> {
    const cameras = await this.ctx.api.pipelineRunner.getAllCameraMetrics.query(
      undefined,
      nodePin(this.ctx.kernel.localNodeId ?? 'hub'),
    )
    return cameraLoadsOf(cameras)
  }

  private folder(): string {
    return sessionsFolderOf(this.settings, this.ctx.dataDir, this.places.hubId)
  }
}

export default MediaTranscodeAddon
