/**
 * HomeKit (HAP) export addon — publishes selected dominevo devices as
 * standalone HomeKit accessories.
 *
 * Operator flow:
 *   1. Install + enable the addon (hub-only, group `export-hap`).
 *   2. On first boot the addon generates a random pincode + bridge
 *      MAC username and persists them in the default instance record
 *      (`hap-bridges`, no JSON sidecar files).
 *   3. The setup URI (`X-HM://…`) is logged AND surfaced via the
 *      `getStatus` cap method so the wizard UI can render the QR.
 *   4. Operator opens iOS Home → + → scan QR → enter pincode.
 *   5. Operator hits "Expose to HomeKit" on individual dominevo devices.
 *      Each exposed device is published as its OWN accessory with its own
 *      mDNS advertisement, sharing one setup code — cameras cannot be
 *      bridged, so nothing is.
 *
 * Exception — the hap-nodejs library's own `HAPStorage` lives under
 * `ctx.dataDir/hap-store/`. That directory is library-internal: the
 * library reads + writes its node-persist pairing blobs there outside
 * of our control. The user directive ("drop all ctx.dataDir/* JSON
 * I/O for addon-owned data") explicitly scopes itself to OUR own data;
 * library-managed blobs are out of scope.
 *
 * ## Two accessory shapes, one rule about coverage
 *
 * `exposeDevice({deviceId})` resolves the device's TYPE to a mapper kind
 * (`mappers/kind.ts`) and hands off:
 *
 *  - a camera → `mappers/camera-accessory.ts`: streams, HKSV recording,
 *    doorbell, motion, intercom, PTZ, battery, privacy and every accessory
 *    child, all as services on one accessory;
 *  - anything else → `mappers/generic-accessory.ts`, driven by the
 *    capability→service table in `mappers/builders/generic/`.
 *
 * The type only picks the SHAPE. What a device publishes is decided by the
 * capabilities bound to it — restricting coverage by type is precisely what
 * confined this exporter to cameras for its first three rounds.
 */

import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import * as path from 'node:path'
import {
  type AddonInitResult,
  armRemovalReconcile,
  carryExposedName,
  BaseAddon,
  type ConfigOption,
  type ConfigSectionWithValues,
  type ConfigUISchema,
  type ConfigUISchemaWithValues,
  type DeviceProxy,
  deviceExportCapability,
  deviceExportStatusInstanceOf,
  deviceRemovalHookCapability,
  EventCategory,
  ExportInstanceUnknownError,
  type ExposedEntity,
  ExportSetupSchema,
  type ExposedNameStore,
  exposedNameStoreOf,
  type IDeviceExportProvider,
  type IDeviceRemovalHookProvider,
  type IScopedLogger,
  integrationInstancesCapability,
  memoizePinnedFfmpeg,
  pruneExposedNames,
  RecordIntegrationInstances,
  readExposedName,
  saveExposedName,
  videoclipsCapability,
} from '@dominevo/types'
import { type ExportTargetEntry, resolveExportFingerprint } from '@dominevo/types/node'
import { uuid as HapUuid } from '@homebridge/hap-nodejs'
import { z } from 'zod'
import {
  accessoryPaired,
  clearPairingFiles,
  initHapStorage,
  publishStandalone,
  unpublishAccessory,
} from './accessory-publisher.js'
import { type ActionExportEntry, ActionExports } from './action-exports.js'
import {
  type AnnounceNetwork,
  AnnounceNetworkWatch,
  PartlyUnpublishedError,
} from './announce-network.js'
import { BridgeHost } from './bridge-host.js'
import { BridgeInstance } from './bridge-instance.js'
import { isBridgeable, shouldBridge } from './bridge-policy.js'
import type { TelevisionSettings } from './mappers/builders/television/television-inputs.js'
import { type ExportHapActions, exportHapActions } from './custom-actions.js'
import {
  createHapRemovalHook,
  type ExposureMove,
  moveExposureRecord,
} from './device-removal-hook.js'
import { carryForward } from './exposed-entry.js'
import { HAP_NAME_RULE, hapNameValidator } from './exposed-name.js'
import {
  type ExportDeviceSettings,
  type ExposedConfigEntry,
  HAP_EXPOSURE_NAME,
  type HapBridgeExportsBody,
  hapBridgeExportsKind,
  type KeptPairing,
} from './hap-export-records.js'
import { resolveDefaultBridge } from './hap-identity.js'
import {
  HAP_DEFAULT_INSTANCE_ID,
  type HapBridgeBody,
  hapBridgesKind,
  hapPersistDirOf,
  identityOfBody,
} from './hap-instance-kinds.js'
import { bridgeSetupUri } from './hap-setup-uri.js'
import type { HksvBuildOutcome } from './hksv/build-outcome.js'
import { HksvBuildOutcomes } from './hksv/build-outcome.js'
import { createBoundedFfmpegRunner } from './hksv/clip-ffmpeg-run.js'
import { createClipLocationPorts, HksvClipLocation } from './hksv/clip-location.js'
import { CLIP_REMUX_TIMEOUT_MS, createClipRemuxer } from './hksv/clip-remux.js'
import { HksvClipStore } from './hksv/clip-store.js'
import { CLIP_THUMBNAIL_TIMEOUT_MS, createClipThumbnailMinter } from './hksv/clip-thumbnail.js'
import { describeHapControllers } from './hksv/controller-census.js'
import { recordabilityTokenFor } from './hksv/recordability-token.js'
import { describeHomekitRecording, readHomekitRecordingActive } from './hksv/recording-active.js'
import {
  createHksvClipPlanes,
  HKSV_CLIP_MEDIA_PREFIX,
  HKSV_CLIP_THUMB_PREFIX,
  type HksvClipPlanes,
} from './hksv/videoclips-plane.js'
import type { HksvCameraFacts } from './hksv/videoclips-source.js'
import { createHksvVideoclipsProvider } from './hksv/videoclips-source.js'
import { refreshWipesPairing, withKeptPairing } from './kept-pairings.js'
import { rowsForCaps } from './mappers/builders/generic/cap-service-table.js'
import {
  createHapDecodeMemos,
  type HapDecodeMemos,
} from './mappers/builders/stream-hwaccel-memo.js'
import { exportableCapsOf } from './mappers/generic-accessory.js'
import {
  type DeviceMapper,
  getMapperFactory,
  HAP_EXPORTABLE_DEVICE_TYPES,
  type Mapper,
  type MapperKind,
  pickMapperKind,
  SUPPORTED_MAPPER_KINDS,
} from './mappers/index.js'
import { accessoryUuidFor } from './mappers/kind.js'
import { MediaPlayerNotBoundError } from './mappers/television-accessory.js'
import { NoExportableCapabilityError } from './mappers/generic-accessory.js'
import { BootAttachWait } from './boot-attach-wait.js'
import {
  type AccessoryShape,
  accessoryShapeKey,
  type BuiltAccessoryShape,
  AccessoryShapeSchema,
  describeShapeChange,
  normaliseShapeInputs,
  PUBLISH_HOLD_MAX_WINDOWS,
  SHAPE_REMOVAL_CONFIRM_MS,
  shapeCapsFor,
  shapeRemovals,
} from './reconcile/accessory-shape.js'
import { syncStateFromJson, syncStateToJson } from './reconcile/sync-state.js'

/**
 * What an entry with no stored settings is read as — and what a camera
 * exported TODAY is built from. Exported so a spec can assert the one thing
 * that matters about it: it must resolve to NOT recording, or "off by default"
 * is true only for cameras exposed before the flip.
 */
export const DEFAULT_DEVICE_SETTINGS: ExportDeviceSettings = {
  streamPreference: 'auto',
}

/**
 * Whether this camera offers Apple's NEW camera service alongside the classic
 * one — `camera-multi-tier-rtp-stream-management` (0x8031), where HEVC and 4K
 * live.
 *
 * ABSENT MEANS ON, like `resolveHksvRecording` and for the same reason: a
 * camera exposed before this field existed must not silently lose it. Only an
 * explicit `false` turns it off.
 *
 * Safe as a default because the FALLBACK is the controller's own and it was
 * measured: iOS reads the new service's characteristics and, finding it
 * unusable, opens its session on the classic one two seconds later. Until the
 * negotiation is built we say `streaming-enabled: false`, so declining is the
 * only thing a controller can do with it.
 */
/**
 * Keep a copy of what we send HomeKit, for this camera.
 *
 * ABSENT MEANS ON, for the same reason as `resolveHksvRecording` and one
 * stronger: HKSV has no read-back, so every recording made while this said
 * "off by accident" is gone permanently. Only an explicit `false` turns it off.
 */
export function resolveKeepHomekitClips(
  settings: ExportDeviceSettings | null | undefined,
): boolean {
  return settings?.keepClips !== false
}

/** This addon's id, as the manifest declares it and the registry knows it. */
export const EXPORT_HAP_ADDON_ID = 'export-hap'

/**
 * The narrow view of a persisted exposure the clip source needs. Structural, so
 * the source and its spec do not need the whole config entry.
 */
export interface HksvCameraEntry {
  readonly mapperKind: MapperKind
  readonly settings?: ExportDeviceSettings
}

/**
 * Whether a camera HAS a HomeKit clip source, read from the authorities that
 * already own each half.
 *
 * The source exists because the camera is EXPORTED to HomeKit and HomeKit
 * RECORDING is on for it, and it goes away when either goes off (D550, D569 §
 * 5). There is no third switch: a knob of this source's own would be a second
 * authority over somebody else's decision (D62), and this function is the only
 * place the two are read together.
 *
 * `keepClips` is deliberately NOT part of existence. It governs the TEE, and
 * the clips already kept are still the truth about this camera — so the row
 * stays and says the copies are off, which is D62's other half: an off switch
 * is REPORTED off, never made to look like a broken camera.
 */
export function describeHksvCamera(
  entry: HksvCameraEntry | null,
  lastBuild: HksvBuildOutcome | null,
  homekitRecording: boolean | null,
): HksvCameraFacts {
  const isCamera = entry !== null && entry.mapperKind === 'camera'
  return {
    exported: isCamera,
    // HomeKit's own answer, or `null` when this camera was never offered
    // recording. Never a value of ours — see `hksv/recording-active.ts`.
    homekitRecording: isCamera ? homekitRecording : null,
    keepingClips: isCamera && resolveKeepHomekitClips(entry.settings),
    lastBuild,
  }
}

/** What ships, and what an unset global resolves to. */
export const DEFAULT_CLIP_RETENTION_DAYS = 14

/**
 * The least time between two forced rebuilds of one accessory (a builder asked for one although
 * its shape key did not move). A rebuild makes a controller see the accessory vanish and come
 * back, so a builder that keeps asking is paced, never obeyed on every request.
 */
export const FORCED_REBUILD_MIN_INTERVAL_MS = 60_000

/** The rails on the retention itself. Zero would silently disable the tee. */
const MIN_CLIP_RETENTION_DAYS = 1
const MAX_CLIP_RETENTION_DAYS = 365

/**
 * This camera's retention in days: per-device override → global default →
 * {@link DEFAULT_CLIP_RETENTION_DAYS}.
 *
 * The cascade rule the repo already pays for (`stationary-settings.ts`):
 * **reset == unset**. A cleared override and a key that was never written must
 * resolve to the same number, or the Reset button is a lie. A value outside the
 * rails is not stored as a lie either — it falls back rather than turning the
 * tee into a no-op (0 days) or an unbounded archive.
 */
export function resolveClipRetentionDays(
  settings: ExportDeviceSettings | null | undefined,
  globalDefaultDays: number,
): number {
  const fleet = clampRetentionDays(globalDefaultDays) ?? DEFAULT_CLIP_RETENTION_DAYS
  return clampRetentionDays(settings?.clipRetentionDays) ?? fleet
}

function clampRetentionDays(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < MIN_CLIP_RETENTION_DAYS) {
    return null
  }
  return Math.min(Math.floor(value), MAX_CLIP_RETENTION_DAYS)
}

export function resolveMultiTierService(
  settings: ExportDeviceSettings | null | undefined,
): boolean {
  // DEFAULT OFF, 2026-09-17. It shipped default-ON on the measurement that iOS
  // reads the service and falls back harmlessly. Then the operator's whole
  // HomeKit stopped working with it live, and the honest position is that a
  // structural change made to EVERY camera accessory is the first suspect for
  // a failure that affects every camera.
  //
  // The cause is not established -- duplicate `export-hap` runners were live
  // at the same time and are a sufficient explanation on their own. This flips
  // the default rather than deleting the work, so the two can be separated:
  // with it off the fleet is byte-for-byte the accessory that worked, and it
  // can be turned back on for ONE camera once the runner duplication is
  // understood.
  return settings?.multiTierService === true
}

// ── Stream preference options ────────────────────────────────────────
//
// One source-stream picker per exporter — Alexa and HomeKit share the
// list (Alexa's is in `export-alexa.addon.ts`). Options are the three
// dominevo profile slots (`high`/`mid`/`low`) plus the smart `auto`
// default; native camStream ids are intentionally excluded to keep
// operator choices portable across camera swaps.

const HAP_STREAM_PREFERENCE_OPTIONS: readonly ConfigOption[] = [
  { value: 'auto', label: 'Auto (closest to 1080p)' },
  { value: 'high', label: 'High' },
  { value: 'mid', label: 'Mid' },
  { value: 'low', label: 'Low' },
]

/** One device's advertised HAP state, persisted in the addon store. JSON-plain
 *  mirror of `ExportTargetEntry` from `@dominevo/types/node`. Keyed by
 *  `String(deviceId)` in the `exportSyncState` store key. `externalIds` holds
 *  the deterministic accessory UUID (diagnostic; rebuild uses the live mapper). */
const ExportTargetEntrySchema = z.object({
  fingerprint: z.string(),
  externalIds: z.array(z.string()),
})
export type ExportTargetEntryJson = z.infer<typeof ExportTargetEntrySchema>

interface ExportHapConfig {
  readonly interfaceName: string
  /**
   * Fleet default for how many days a kept HomeKit clip survives. Per camera
   * overridable; see {@link resolveClipRetentionDays}.
   */
  readonly clipRetentionDays: number
}

/** Durable per-device export sync state — the Phase-C reconciler cache, kept under the
 *  addon-store key `exportSyncState` (the key the addon always used).
 *  Key = `String(deviceId)`, value = the device's export fingerprint at last
 *  attach. Drives `diffExportTargets`: an unchanged restart hashes to the same
 *  fingerprint → no rebuild. */
export const ExportSyncStateSchema = z.record(z.string(), ExportTargetEntrySchema)

/**
 * The shape each exposed accessory was last PUBLISHED with, under the addon-store
 * key `lastPublishedShapes`, keyed `<instanceId>:<deviceId>`. A fingerprint says
 * THAT a shape moved; this says what it was, so a start can tell "the device
 * stack is not up yet" from "the device changed while the addon was down".
 * Each value is an `AccessoryShape`, parsed per entry when it is read: one entry
 * that no longer parses is dropped alone and the others keep holding.
 */
export const LastPublishedShapesSchema = z.record(z.string(), z.unknown())

/** What a start that cannot read a device's shape at all holds its publish on. */
const SHAPE_UNREAD_AT_START = 'shape unreadable at start'

/** Generic `device-export` setup block — pairing QR + copyable rows + note. */
type ExportSetup = z.infer<typeof ExportSetupSchema>

/** The device-page tab the exporters share. */
const EXPORT_TAB = { id: 'export', label: 'Export', icon: 'share-2', order: 80 }

/** An enabled bridge that is not up because its network is not known: what its records say. */
interface HeldBridge {
  readonly id: string
  readonly name: string
  readonly exposure: HapBridgeExportsBody
}

const DEFAULT_CONFIG: ExportHapConfig = {
  interfaceName: '',
  clipRetentionDays: DEFAULT_CLIP_RETENTION_DAYS,
}

interface DeviceManagerApi {
  readonly deviceManager?: {
    readonly getDevice: {
      query: (input: { deviceId: number }) => Promise<{
        readonly id: number
        readonly name: string
        readonly type: string
      } | null>
    }
  }
}

/** What this addon reads off a device record: its label, and the accessory
 *  shape its type implies. */
interface DeviceSummary {
  readonly name: string
  readonly type: string
}

/** The shape a device would be built with now, as one reconcile read it. */
interface CurrentAccessoryShape {
  readonly key: string
  readonly shape: AccessoryShape
  /** Whether the features took part in `key` (a probed device); unprobed ones are carried forward. */
  readonly featuresCompared: boolean
}

/** A read of the per-bridge HomeKit name: an answer (a name, or none stored), or no answer. */
type ExposedNameRead =
  | { readonly kind: 'answered'; readonly name: string | null }
  | { readonly kind: 'unreadable' }

// HAP-banned trivial pincodes (per spec).
const BANNED_PINCODES = new Set<string>([
  '000-00-000',
  '111-11-111',
  '222-22-222',
  '333-33-333',
  '444-44-444',
  '555-55-555',
  '666-66-666',
  '777-77-777',
  '888-88-888',
  '999-99-999',
  '123-45-678',
  '876-54-321',
])

function generateUsername(): string {
  const bytes = randomBytes(6)
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(':')
}

function generatePincode(): string {
  for (let i = 0; i < 50; i++) {
    let pin = ''
    const buf = randomBytes(8)
    for (let j = 0; j < 8; j++) pin += (buf[j]! % 10).toString()
    const formatted = `${pin.slice(0, 3)}-${pin.slice(3, 5)}-${pin.slice(5)}`
    if (!BANNED_PINCODES.has(formatted)) return formatted
  }
  // Statistically unreachable; throw rather than return a banned code.
  throw new Error('export-hap: failed to generate a non-trivial pincode')
}

/** What a change to a record did, as `onChanged` reports it. */
type InstanceChange = 'created' | 'updated' | 'enabled' | 'deleted'

/** A queued write of the operator that waits longer than this is said once in the log. */
const QUEUED_WRITE_SLOW_MS = 5_000

const DEFAULT_BRIDGE_NAME = 'Dominevo Bridge'

function buildBridgeUuid(bridgeName: string): string {
  return HapUuid.generate(`dominevo:bridge:${bridgeName}:${Date.now()}`)
}

/**
 * The ids of the migrations this addon used to ship (planning#916). Their applied ledger rows stay
 * in the database; declaring the ids keeps the engine from reading those rows as a newer database.
 */
const RETIRED_MIGRATION_IDS: readonly string[] = [
  'export-hap/2026-11-03-fixed-pin-to-keychain',
  'export-hap/2026-11-03-interface-name-per-node',
  'export-hap/2026-11-04-bridge-name-to-instance',
  'export-hap/2026-11-04-drop-exposure-keys',
  'export-hap/2026-11-04-drop-global-knob-rows',
  'export-hap/2026-11-04-drop-global-knobs',
  'export-hap/2026-11-04-exposure-to-record',
  'export-hap/2026-11-04-identity-to-default-instance',
]

export class ExportHapAddon extends BaseAddon<ExportHapConfig> {
  /** The running bridges, by instance id: one runtime per ENABLED `hap-bridges` record. */
  protected readonly bridges = new Map<string, BridgeInstance>()
  /** Start / stop / regenerate of bridges run one at a time: they share one HAP storage. */
  private lifecycle: Promise<void> = Promise.resolve()
  /** Why an enabled bridge is not (completely) up, by instance id. */
  private readonly startFailures = new Map<string, string>()
  private lastError: string | undefined
  /** The HomeKit instances (D985): one record per bridge identity. */
  private instances: RecordIntegrationInstances<HapBridgeBody> | null = null
  /** Which network HomeKit is announced on (D1243). `null` until `startAnnouncing`. */
  private announce: AnnounceNetworkWatch | null = null
  /** The network the bridges are started on; `null` while nothing may be published. */
  private network: AnnounceNetwork | null = null
  /**
   * What this PROCESS remembers about decode hardware, shared by every camera
   * mapper: the decoder addon's per-node reading (60 s), and the backend that
   * last died at init (60 s).
   *
   * Owned here rather than as a module global for the reason `HwAccelCache`
   * itself records — a module global outlives an addon respawn and survives an
   * operator changing the decoder backend. Owned here rather than per mapper
   * because the whole point is that camera B does not re-pay camera A's failed
   * hardware init.
   */
  private readonly decodeMemos: HapDecodeMemos = createHapDecodeMemos()
  /**
   * This node's PINNED ffmpeg (D540) — asked once, shared by every child this
   * addon spawns: live HomeKit streams, the HKSV prebuffer and the clip passes.
   * All three used to spawn a bare `'ffmpeg'`, the HOST's binary, while the
   * broker next to them ran ours. It rejects rather than naming PATH.
   */
  private readonly pinnedFfmpeg = memoizePinnedFfmpeg(() => this.ctx.deps.ensureFfmpeg())
  /**
   * Where HomeKit's own clips are kept.
   *
   * ONE per addon: HomeKit Secure Video is a SINK — HAP has no read-back, so a
   * clip is ours only if we kept a copy of what we SENT — and the copy has to
   * be pruned against bounds that span every camera, which a per-camera store
   * could not see. Created at boot rather than lazily so the directory's
   * failure to exist is one line at boot and not a surprise mid-recording.
   */
  private hksvClipStore: HksvClipStore | null = null
  /** Resolves the declared `homekitClips` location; the doorbell invalidates it. */
  private hksvClipLocation: HksvClipLocation | null = null
  /**
   * What `buildHksvRecording` decided per camera, in this process.
   *
   * A MIRROR of the build, written by it and read only to be REPORTED: the
   * clip source's `index-empty` ("the switch says record and the store holds
   * nothing") is only honest if it can name which refusal fired (D571).
   */
  private readonly hksvBuilds = new HksvBuildOutcomes()
  /** The devices that had nothing to build from at the start: warned about only if they stay so. */
  private readonly bootAttachWait = new BootAttachWait({
    wanted: (instanceId, deviceId) => {
      const inst = this.bridges.get(instanceId)
      return inst !== undefined && !inst.stopped && inst.findEntry(deviceId) !== null
    },
    warn: (deviceId, message, meta) =>
      this.ctx.logger.withTags({ deviceId }).warn(message, { meta: { ...meta } }),
    info: (deviceId, message, meta) =>
      this.ctx.logger.withTags({ deviceId }).info(message, { meta: { ...meta } }),
  })
  /** Television state written while the entry was still being built (`<instance>:<device>`). */
  private readonly pendingTelevision = new Map<string, TelevisionSettings>()
  /** The clip byte + still routes. `null` until `onInitialize` has served them. */
  private hksvClipPlanes: HksvClipPlanes | null = null

  constructor() {
    super({ ...DEFAULT_CONFIG })
  }

  protected async onInitialize(): Promise<AddonInitResult<ExportHapActions>> {
    this.declareRetiredMigrations(RETIRED_MIGRATION_IDS)
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('export-hap needs ctx.records — check execution.placement (hub-only)')
    }
    await records.declare({
      'hap-bridges': hapBridgesKind,
      'hap-bridge-exports': hapBridgeExportsKind,
    })
    this.instances = new RecordIntegrationInstances(records, hapBridgesKind, {
      // One HomeKit bridge per record (#422): the operator adds as many as there are Home
      // households to serve. The default one is the identity the addon always had.
      description: {
        role: 'services',
        instanceMode: 'multiple',
        kind: 'bridge',
        canTest: false,
        kinds: [
          {
            id: 'bridge',
            label: 'HomeKit bridge',
            functionCap: 'device-export',
            role: 'services',
          },
        ],
      },
      formSchema: (id) => this.bridgeForm(id),
      initialBody: (name) => ({
        name,
        username: generateUsername(),
        uuid: buildBridgeUuid(name),
        pincode: generatePincode(),
      }),
      mintId: () => `hap-${randomUUID().slice(0, 8)}`,
      configured: (body) => body.username !== '' && body.pincode !== '',
      onChanged: (id, change) => this.enqueue(() => this.applyChange(id, change)),
    })
    await this.ensureDefaultBridge()

    try {
      // hap-nodejs library-internal pairing-state storage (one shared dir;
      // each accessory's AccessoryInfo is keyed by its derived username).
      await initHapStorage(path.join(this.ctx.dataDir, hapPersistDirOf(HAP_DEFAULT_INSTANCE_ID)))
    } catch (err) {
      this.lastError = errMsg(err)
      this.ctx.logger.error('export-hap: HAP storage init failed', {
        meta: { error: this.lastError },
      })
      // Keep going — the provider reports `linkState: 'error'`.
    }

    // WHERE the clips go: the declared `homekitClips` location, resolved
    // through the storage cap and never composed here. `local-path`, because
    // the tee does real `node:fs` I/O on it.
    this.hksvClipLocation = new HksvClipLocation({
      logger: this.ctx.logger.child('hksv-clips'),
      ports: createClipLocationPorts(this.ctx.api),
    })
    this.hksvClipStore = new HksvClipStore({
      logger: this.ctx.logger.child('hksv-clips'),
      resolveRoot: () => this.hksvClipLocation?.root() ?? Promise.resolve(null),
      // The operator's knob, cascaded here and read ONLY here: the store owns
      // no second copy of a camera's retention.
      maxAgeMsFor: (deviceId) =>
        resolveClipRetentionDays(
          this.instanceForDevice(deviceId)?.findEntry(deviceId)?.settings,
          this.config.clipRetentionDays,
        ) *
        24 *
        60 *
        60 *
        1000,
      mintThumbnail: createClipThumbnailMinter({
        runner: createBoundedFfmpegRunner({
          // The node's pinned build (D540), the same resolver the live
          // streaming and recording paths use. One resolution per addon.
          resolveFfmpeg: this.pinnedFfmpeg,
          spawnFn: spawn,
          timeoutMs: CLIP_THUMBNAIL_TIMEOUT_MS,
        }),
      }),
      // The faststart pass. Its own, larger budget: this one rewrites the
      // whole file where the still decodes one frame, and the two deadlines
      // answer different questions.
      remuxClip: createClipRemuxer({
        runner: createBoundedFfmpegRunner({
          resolveFfmpeg: this.pinnedFfmpeg,
          spawnFn: spawn,
          timeoutMs: CLIP_REMUX_TIMEOUT_MS,
        }),
      }),
    })

    // The two clip routes. Bytes NEVER travel through a cap call (D9/D18): the
    // cap answers with a URL into these prefixes and this addon serves the
    // bytes itself, with `Range` on the media route so a player can ask for a
    // window. There is no cross-runner hand-off to build — the clips were
    // written by THIS process, to a `local-path` location, and the provider is
    // registered here (see `videoclips-source.ts`).
    //
    // Served HERE, in `onInitialize`, because the hub PULLS an addon's data
    // planes during the node-registration handshake: serving later misses the
    // pull and the route never registers.
    await this.serveHksvClipPlanes()

    // Every enabled bridge starts once the network is known: at once in the usual start.
    await this.startAnnouncing()

    this.ctx.addDisposer(async () => {
      // The bridges go down with the process, and otherwise only when the operator deletes,
      // disables or regenerates one: an unpublish drops the pairing the operator entered a code for.
      this.announce?.stop()
      this.bootAttachWait.dispose()
      await this.enqueue(async () => {
        for (const id of Array.from(this.bridges.keys())) await this.stopInstance(id)
      })
    })

    // ── Reconcile on device lifecycle ────────────────────────────────
    // Vendor providers finish probing caps after our boot attach.
    // `DeviceProvisioned` fires once the persisted export shape lands or
    // changes; `DeviceReady` is the clean post-probe trigger (by the time it
    // fires `device.probed` has flipped true, so `computeExportFingerprint`
    // returns the now-full shape instead of the carried-forward persisted one).
    // Both reconcile per-device; an unchanged restart rebuilds nothing.
    this.subscribeDeviceChangesForReconcile()
    this.subscribeStorageLocationsForClips()

    const provider = this.buildExportProvider()

    // ── The HomeKit clips, as a `videoclips` SOURCE (D571) ──────────────
    //
    // Registered HERE and not anywhere else, because the store is here: the
    // teed clips are files this hub-only process wrote to a `local-path`
    // location, and `videoclips` is a device-scoped COLLECTION wrapper, so an
    // addon declaring it becomes one of every camera's bindings without owning
    // the device. A camera that is not exported to HomeKit — or has HomeKit
    // recording off — gets `[]` from `listSources`, which is cheap and honest.
    //
    // Registered unconditionally, for the same reason the tee is: the gate is
    // per camera and is re-read on every call, so there is no boot-order
    // question to get wrong.
    const clipsProvider = createHksvVideoclipsProvider({
      logger: this.ctx.logger.child('hksv-clips'),
      addonId: EXPORT_HAP_ADDON_ID,
      describeCamera: (deviceId) =>
        describeHksvCamera(
          this.instanceForDevice(deviceId)?.findEntry(deviceId) ?? null,
          this.hksvBuilds.lastFor(deviceId),
          // Read from the published accessory at call time: the characteristic
          // IS the state, and there is no second copy to go stale.
          readHomekitRecordingActive(
            this.instanceForDevice(deviceId)?.exposed.get(String(deviceId))?.accessories ?? [],
          ),
        ),
      readCatalog: async (deviceId) =>
        (await this.hksvClipStore?.listCatalog(deviceId)) ?? {
          kind: 'no-root',
        },
      // The ONE module that interprets a storage location's mode (D385) is
      // also the one that says why there is no root.
      locationRefusal: () => this.hksvClipLocation?.lastRefusal ?? null,
      mediaUrl: (deviceId, stem) => this.hksvClipUrl('media', deviceId, stem),
      thumbnailUrl: (deviceId, stem) => this.hksvClipUrl('thumb', deviceId, stem),
      // The inline read (D558) reaches the same file the route streams, through
      // the store's own layout — nothing else composes a path into the clips
      // location.
      clipFilePath: async (deviceId, stem) =>
        (await this.hksvClipStore?.artifactPath(deviceId, stem, 'clip')) ?? null,
    })

    return {
      providers: [
        { capability: deviceExportCapability, provider },
        { capability: videoclipsCapability, provider: clipsProvider },
        {
          capability: integrationInstancesCapability,
          provider: this.requireInstances().toProvider(),
        },
        // A deleted device's pairing state goes with it (D865).
        { capability: deviceRemovalHookCapability, provider: this.removalHook },
      ],
      customActions: exportHapActions,
      actionHandlers: {
        regenerateBridge: async ({ instanceId }) => this.regenerateBridge(instanceId),
      },
    }
  }

  /** The `device-removal-hook` provider (D865): told by device-manager, caught up from its tombstones. */
  protected get removalHook(): IDeviceRemovalHookProvider {
    if (this.removalHookImpl === null) {
      const hook = createHapRemovalHook({
        logger: this.ctx.logger,
        exposures: () => this.persistedExposures(),
        forgetDevice: (bridgeId, deviceId) => this.forgetRemovedDevice(bridgeId, deviceId),
        moveExposure: (bridgeId, from, to) => this.moveExposedDevice(bridgeId, from, to),
      })
      // One lifecycle at a time: a bridge that starts meanwhile would load the old record and a
      // later write would put the removed device back (a lost update).
      this.removalHookImpl = {
        ...hook,
        onDeviceRemoved: (input) => this.enqueue(() => hook.onDeviceRemoved(input)),
        repointDeviceReferences: (input) => this.enqueue(() => hook.repointDeviceReferences(input)),
      }
    }
    return this.removalHookImpl
  }

  /**
   * Every bridge's exposure, running or not: a disabled bridge, or one whose keychain is
   * unavailable, still has pairing files keyed by uuid and an exposure record that names the device.
   */
  protected async persistedExposures(): Promise<ReadonlyMap<string, HapBridgeExportsBody>> {
    const out = new Map<string, HapBridgeExportsBody>()
    for (const row of await this.requireInstances().listResolved()) {
      const running = this.bridges.get(row.id)
      const body = running?.exposure ?? (await this.exposureHandle().get(row.id))?.data
      if (body !== undefined) out.set(row.id, body)
    }
    for (const [id, inst] of this.bridges) out.set(id, inst.exposure)
    return out
  }

  /** A deleted device leaves the bridge: detached when it runs, dropped from the record when not. */
  protected async forgetRemovedDevice(bridgeId: string, deviceId: number): Promise<void> {
    const key = String(deviceId)
    const inst = this.bridges.get(bridgeId)
    if (inst !== undefined) {
      const known =
        inst.findEntry(deviceId) !== null ||
        (inst.exposure.keptPairings ?? []).some((k) => k.deviceId === key)
      if (known)
        await this.unexposeDevice(inst, key, {
          caller: 'device removed',
          clearPairing: true,
        })
      return
    }
    // The bridge is not running, so no unexpose clears what it remembered of the device.
    const shapeKey = publishedShapeKey(bridgeId, deviceId)
    await this.forgetPublishedShapes((candidate) => candidate === shapeKey)
    const row = await this.exposureHandle().get(bridgeId)
    if (row === null) return
    const devices = row.data.devices.filter((e) => e.deviceId !== key)
    const kept = withKeptPairing(row.data.keptPairings, key, null)
    if (
      devices.length === row.data.devices.length &&
      kept.length === (row.data.keptPairings ?? []).length
    )
      return
    await this.exposureHandle().put({
      id: bridgeId,
      data: { ...row.data, devices, keptPairings: kept },
    })
  }

  /**
   * A device's exposure moves onto another (planning#1204): the old accessory is detached (a
   * running bridge) with its pairing wiped, and the record names the target. The target's
   * accessory attaches when the bridge next loads its record.
   */
  protected async moveExposedDevice(
    bridgeId: string,
    from: number,
    to: number,
  ): Promise<ExposureMove> {
    const inst = this.bridges.get(bridgeId)
    const body = inst?.exposure ?? (await this.exposureHandle().get(bridgeId))?.data
    const move = body === undefined ? null : moveExposureRecord(body, from, to)
    if (move === null) throw new Error(`bridge ${bridgeId} no longer exposes device ${from}`)
    if (inst !== undefined) {
      await this.unexposeDevice(inst, String(from), {
        caller: 'device re-pointed',
        clearPairing: true,
      })
      await this.setExposedDevices(inst, move.body.devices, move.body.keptPairings ?? [])
    } else {
      await this.exposureHandle().put({ id: bridgeId, data: move.body })
    }
    // The bridge's exposed name follows the device; a failure is said, never blocks the move.
    try {
      await carryExposedName(this.nameStore(), bridgeId, from, to)
    } catch (err: unknown) {
      this.ctx.logger.warn('export-hap: exposed name NOT carried to the re-point target', {
        tags: { deviceId: from },
        meta: { bridgeId, to, error: String(err) },
      })
    }
    return move
  }

  private removalHookImpl: IDeviceRemovalHookProvider | null = null

  /** Catch up on deletions missed while this addon was down (D865) — tombstones only. */
  override async onHubReachable(): Promise<void> {
    await super.onHubReachable()
    this.ctx.addDisposer(
      armRemovalReconcile({
        api: this.ctx.api,
        logger: this.ctx.logger,
        remove: (input) => this.removalHook.onDeviceRemoved(input),
      }),
    )
  }

  // ── Bridge lifecycle ────────────────────────────────────────────

  /** Run one start / stop / regenerate at a time: bridges share one HAP storage and one clip store. */
  protected enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.lifecycle.then(job).finally(() => this.reportUnpublished())
    this.lifecycle = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /** {@link enqueue} for a write of the operator, which says so once when it is kept waiting. */
  private enqueueWrite<T>(
    write: string,
    deviceId: string | number | null,
    job: () => Promise<T>,
  ): Promise<T> {
    const timer = setTimeout(() => {
      this.ctx.logger.warn('export-hap: a HomeKit change is waiting for the bridges to be ready', {
        ...(deviceId === null ? {} : { tags: { deviceId: Number(deviceId) } }),
        meta: { write, waitedMs: QUEUED_WRITE_SLOW_MS },
      })
    }, QUEUED_WRITE_SLOW_MS)
    timer.unref()
    return this.enqueue(() => {
      clearTimeout(timer)
      return job()
    })
  }

  /** The bridge that owns a device: the one that exposes it (the default first), else the default, else any. */
  private instanceForDevice(deviceId: number): BridgeInstance | null {
    const key = String(deviceId)
    const ordered = [...this.bridges.values()].toSorted(
      (x, y) => Number(y.id === HAP_DEFAULT_INSTANCE_ID) - Number(x.id === HAP_DEFAULT_INSTANCE_ID),
    )
    return (
      ordered.find((b) => b.exposed.has(key)) ??
      ordered.find((b) => b.findEntry(deviceId) !== null) ??
      ordered[0] ??
      null
    )
  }

  /** The interface HAP is given; `undefined` = every network, on purpose or as the logged fallback. */
  private get bind(): string | undefined {
    return this.network?.bind
  }

  /** What stops every bridge from being published right now, or `null`. */
  private get heldReason(): string | null {
    if (this.announce === null || this.network !== null) return null
    return this.announce.problem ?? 'HomeKit is not announced yet: its network is being read.'
  }

  /**
   * Find the network HomeKit is announced on and publish the bridges there. An address that is
   * not known yet leaves them down, and the watch publishes them when it is or when its wait ends.
   */
  protected async startAnnouncing(): Promise<void> {
    const watch = new AnnounceNetworkWatch({
      configured: this.config.interfaceName.trim(),
      readNetworks: async () => {
        const [addresses, list] = await Promise.all([
          this.ctx.api.localNetwork.getAddresses.query(),
          this.ctx.api.localNetwork.list.query(),
        ])
        return { internal: addresses.roles.internal.resolved, interfaces: list.interfaces }
      },
      interfaces: () => this.hostInterfaces(),
      logger: this.ctx.logger,
      publishOn: (network) => this.enqueue(() => this.publishEveryBridge(network)),
    })
    this.announce = watch
    const unsubscribe = this.ctx.eventBus.subscribe(
      { category: EventCategory.LocalNetworkChanged },
      () => void watch.check(),
    )
    this.ctx.addDisposer(async () => {
      unsubscribe()
      watch.stop()
    })
    await watch.check()
  }

  protected hostInterfaces(): ReturnType<typeof networkInterfaces> {
    return networkInterfaces()
  }

  /**
   * Every enabled bridge on `network`, the default one first so it owns the unsalted accessory
   * identities. A bridge started on another network is stopped and started again: the identities
   * derive from the records and the pairing files stay, so nothing has to be paired again. One
   * already on it only gets what could not be published before, so a retry disturbs nothing that
   * works. Rejects, naming them, while anything is left unpublished.
   *
   * What a controller knows an accessory by is kept too: HAP stores the ids of everything it ever
   * published here and gives them back (`publishStandalone`).
   */
  protected async publishEveryBridge(network: AnnounceNetwork): Promise<void> {
    const resolved = await this.requireInstances().listResolved()
    this.network = network
    const ordered = resolved.toSorted(
      (x, y) => Number(y.id === HAP_DEFAULT_INSTANCE_ID) - Number(x.id === HAP_DEFAULT_INSTANCE_ID),
    )
    for (const row of ordered) {
      try {
        const running = this.bridges.get(row.id)
        const startedOn = running?.startedOn ?? null
        if (running !== undefined && startedOn !== null && startedOn.bind === network.bind) {
          await this.publishWhatFailed(running)
        } else {
          await this.startInstance(row.id)
        }
      } catch (err) {
        this.ctx.logger.error('export-hap: bridge failed to start', {
          meta: { instanceId: row.id, error: errMsg(err) },
        })
      }
    }
    const problem = this.unpublishedProblem(undefined)
    if (problem !== null) throw new PartlyUnpublishedError(problem)
  }

  /** The exposed devices of a bridge whose publish failed and that are not live since. */
  private unpublishedDevices(inst: BridgeInstance): readonly string[] {
    return [...inst.publishFailed].filter(
      (id) => !inst.exposed.has(id) && inst.findEntry(Number.parseInt(id, 10)) !== null,
    )
  }

  /** What one bridge, or (no id) any of them, should have on the network and has not, or `null`. */
  private unpublishedProblem(instanceId: string | undefined): string | null {
    const wanted = (id: string) => instanceId === undefined || id === instanceId
    const parts = [...this.startFailures].flatMap(([id, why]) => (wanted(id) ? [why] : []))
    for (const inst of this.bridges.values()) {
      if (!wanted(inst.id) || this.startFailures.has(inst.id)) continue
      const devices = this.unpublishedDevices(inst).length
      const actions = inst.actionExports?.unpublished().length ?? 0
      if (devices + actions === 0) continue
      parts.push(`${inst.name} (${devices} devices and ${actions} actions)`)
    }
    return parts.length === 0
      ? null
      : `Not published to HomeKit: ${parts.join(', ')}. It is tried again.`
  }

  /** Tell the network watch what is not published: it holds the one retry of all of it (D1243). */
  private reportUnpublished(): void {
    this.announce?.noteUnpublished([
      ...[...this.startFailures.keys()].map((id) => `bridge:${id}`),
      ...[...this.bridges.values()].flatMap((inst) => [
        ...this.unpublishedDevices(inst).map((id) => `device:${inst.id}:${id}`),
        ...(inst.actionExports?.unpublished() ?? []).map((id) => `action:${inst.id}:${id}`),
      ]),
    ])
  }

  /** Only the accessories whose publish failed: the ones that are live stay as they are. */
  private async publishWhatFailed(inst: BridgeInstance): Promise<void> {
    for (const deviceId of this.unpublishedDevices(inst)) {
      const entry = inst.findEntry(Number.parseInt(deviceId, 10))
      // A reconcile that is at this device publishes it itself, or leaves it for the next attempt.
      if (entry === null || inst.reconcileFlights.has(deviceId)) continue
      await this.runFlight(inst, deviceId, () => this.reattachOnBoot(inst, entry))
    }
    await inst.actionExports?.attachAll()
  }

  private requireBridge(instanceId: string): BridgeInstance {
    const inst = this.bridges.get(instanceId)
    if (inst === undefined && this.heldReason !== null) throw new Error(this.heldReason)
    if (inst === undefined) throw new ExportInstanceUnknownError(EXPORT_HAP_ADDON_ID, instanceId)
    return inst
  }

  /**
   * Re-attach one exposed device at boot. A device whose caps a composer grafts
   * later has nothing to build yet: that is not a failure, the reconcile
   * attaches it when the binding arrives (`reconcileDevice`, exposed-but-unbuilt).
   */
  protected async reattachOnBoot(inst: BridgeInstance, entry: ExposedConfigEntry): Promise<void> {
    const log = this.ctx.logger.withTags({
      deviceId: Number.parseInt(entry.deviceId, 10),
    })
    if (await this.startPublishHeld(inst, entry, log)) return
    try {
      // `attachMapper` records and persists the shape the accessory was built from.
      await this.attachMapper(inst, entry)
    } catch (err) {
      const deviceId = Number.parseInt(entry.deviceId, 10)
      if (err instanceof MediaPlayerNotBoundError) {
        log.info(
          'export-hap: not attached at boot — no media-player binding yet, the reconcile attaches it when the caps arrive',
        )
        this.bootAttachWait.defer(inst.id, deviceId, 'no media-player binding')
        return
      }
      if (err instanceof NoExportableCapabilityError) {
        // The same wait as above: the device's capabilities are bound after this addon starts.
        log.info(
          'export-hap: not attached at boot — no exportable capability bound yet, the reconcile attaches it when the caps arrive',
          { meta: { reason: err.reason } },
        )
        this.bootAttachWait.defer(inst.id, deviceId, err.reason)
        return
      }
      log.warn('export-hap: failed to re-attach mapper on boot', {
        meta: { error: errMsg(err) },
      })
    }
  }

  /**
   * Whether a start must NOT publish this device yet. A hub restart brings the
   * addon up before the providers and the composer: the bindings, the features
   * and the stream profiles read then are a fraction of the device, and an
   * accessory built from them was republished once per piece that arrived
   * (three publishes per start, planning#1340). What is missing against the
   * shape last published is an unconfirmed removal (D49): the publish waits for
   * the shape to be whole, or for the confirming read `SHAPE_REMOVAL_CONFIRM_MS`
   * later, whichever comes first. A device never published, or one whose shape
   * only gained something, is published at once. So is an accessory that rides
   * the bridge: the bridge is published without waiting, and an accessory
   * missing from it reads to a paired Home as removed, with its room and its
   * automations — worse than the republish the hold would save.
   */
  private async startPublishHeld(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
    log: IScopedLogger,
  ): Promise<boolean> {
    const numericId = Number.parseInt(entry.deviceId, 10)
    if (!Number.isFinite(numericId)) return false
    if (ridesBridge(entry)) return false
    const last = await this.lastPublishedShape(inst, numericId)
    if (last === undefined) return false
    const current = await this.readCurrentShape(inst, numericId)
    const missing =
      current === null
        ? [SHAPE_UNREAD_AT_START]
        : shapeRemovals(last, current.shape, {
            featuresCompared: current.featuresCompared,
            unbuilt: true,
          })
    return !this.removalsConfirmed(inst, entry.deviceId, missing, log, 'unbuilt')
  }

  /** Bring a record's runtime up from the record: (re)publish its bridge and every exposed device. */
  protected async startInstance(id: string): Promise<void> {
    try {
      await this.bringUp(id)
    } catch (err) {
      const name = this.bridges.get(id)?.name ?? (await this.bridgeNameOf(id))
      this.startFailures.set(id, `${name} (${errMsg(err)})`)
      throw err
    }
  }

  /** A bridge's name for a message, its id when the record cannot be read. */
  private async bridgeNameOf(id: string): Promise<string> {
    try {
      const rows = await this.requireInstances().listResolved()
      return rows.find((row) => row.id === id)?.body.name ?? id
    } catch {
      return id
    }
  }

  private async bringUp(id: string): Promise<void> {
    await this.stopInstance(id)
    if (this.heldReason !== null) {
      this.ctx.logger.info('export-hap: bridge not started — it waits for its network', {
        meta: { instanceId: id, reason: this.heldReason },
      })
      return
    }
    const resolved = await this.requireInstances().readResolved(id)
    if (resolved === null || !resolved.enabled) return
    if (resolved.secrets === 'unavailable') {
      this.ctx.logger.error(
        'export-hap: bridge not started — the keychain cannot serve its setup code',
        { meta: { instanceId: id } },
      )
      this.startFailures.set(id, `${resolved.body.name} (its setup code is not available)`)
      return
    }
    const identity = identityOfBody(resolved.body)
    const exposure = await this.loadExposure(id)
    const inst = new BridgeInstance(
      id,
      resolved.body.name,
      identity,
      new BridgeHost({
        displayName: resolved.body.name,
        uuid: identity.uuid,
        pincode: identity.pincode,
        bind: this.bind,
        logger: this.ctx.logger,
      }),
      exposure,
    )
    this.bridges.set(id, inst)
    this.warnOnDuplicateName(inst)

    // Sweep the persisted `exposed` list and drop entries whose
    // `mapperKind` no longer maps to a registered factory (legacy
    // entries written by an earlier shape of the addon, or entries
    // whose persist write was interrupted before the kind field
    // landed). Persist the cleaned list once so subsequent boots are
    // quiet — without this, the no-mapper warn keeps firing at every
    // restart even after every exposed device has been re-published.
    const validKinds = new Set<MapperKind>(SUPPORTED_MAPPER_KINDS)
    const cleaned = inst.exposure.devices.filter((entry) => {
      if (validKinds.has(entry.mapperKind)) return true
      this.ctx.logger
        .withTags({ deviceId: Number.parseInt(entry.deviceId, 10) })
        .info('export-hap: dropping stale exposed entry (unknown mapperKind)', {
          meta: { mapperKind: entry.mapperKind },
        })
      return false
    })
    if (cleaned.length !== inst.exposure.devices.length) {
      await this.setExposedDevices(inst, cleaned)
    }

    // Re-attach mappers for the surviving entries.
    for (const entry of cleaned) {
      await this.reattachOnBoot(inst, entry)
    }

    inst.actionExports = new ActionExports(
      {
        api: this.ctx.api,
        logger: this.ctx.logger,
        instanceId: id,
        publish: async (accessory) => {
          const bridged = await inst.bridgeHost.add(accessory)
          if (bridged) return
          await publishStandalone(accessory, {
            pincode: inst.pincode,
            port: 0,
            bind: this.bind,
            logger: this.ctx.logger,
          })
        },
        unpublish: async (accessory) => {
          if (inst.bridgeHost.holds(accessory)) {
            inst.bridgeHost.remove(accessory)
            return
          }
          await unpublishAccessory(accessory, this.ctx.logger)
        },
        persist: (entries) => this.setExposedActions(inst, entries),
      },
      inst.exposure.actions,
    )
    await inst.actionExports.attachAll()
    // The operator may have deleted an action while this addon was down.
    await inst.actionExports.reconcile()
    inst.startedOn = { bind: this.bind }
    this.ctx.logger.info('export-hap: bridge started', {
      meta: { instanceId: id, name: inst.name, devices: inst.exposed.size },
    })
  }

  /** Take a bridge's runtime down. Its pairing files stay: a stop is not a withdrawal. */
  protected async stopInstance(id: string): Promise<void> {
    this.startFailures.delete(id)
    const inst = this.bridges.get(id)
    if (inst === undefined) return
    this.bridges.delete(id)
    inst.stopped = true
    for (const timer of inst.pendingRebuildTimers.values()) clearTimeout(timer)
    inst.pendingRebuildTimers.clear()
    for (const gate of inst.forcedRebuildGates.values()) {
      if (gate.timer !== null) clearTimeout(gate.timer)
    }
    inst.forcedRebuildGates.clear()
    for (const deferred of inst.deferredRemovals.values()) clearTimeout(deferred.timer)
    inst.deferredRemovals.clear()
    await inst.actionExports?.dispose()
    await this.detachAll(inst)
    await inst.bridgeHost.dispose()
  }

  /** A record changed: re-apply it. An edit that moved nothing the bridge publishes republishes nothing. */
  protected async applyChange(id: string, change: InstanceChange): Promise<void> {
    if (change === 'deleted') {
      await this.removeInstance(id)
      return
    }
    const resolved = await this.requireInstances().readResolved(id)
    if (resolved === null || !resolved.enabled) {
      await this.stopInstance(id)
      return
    }
    const running = this.bridges.get(id)
    if (change === 'updated' && running !== undefined && resolved.secrets === 'resolved') {
      const next = identityOfBody(resolved.body)
      const same =
        running.name === resolved.body.name &&
        running.identity.uuid === next.uuid &&
        running.identity.username === next.username &&
        running.identity.pincode === next.pincode
      if (same) return
    }
    await this.startInstance(id)
  }

  /**
   * A bridge was deleted: unpublish it, wipe the pairing state of every accessory it carried (a
   * leftover blob makes a re-created accessory advertise as already paired) and drop its exposure.
   */
  protected async removeInstance(id: string): Promise<void> {
    const inst = this.bridges.get(id)
    // A bridge that is not running (disabled, keychain unavailable) still has an exposure record
    // naming its devices and the pairings kept for unexposed ones: those files are keyed by uuid.
    const uuids = inst?.pairingUuids() ?? (await this.persistedPairingUuids(id))
    await this.stopInstance(id)
    for (const uuid of uuids) clearPairingFiles(uuid, this.ctx.logger, `bridge ${id} removed`)
    await this.exposureHandle().delete(id)
    if (id === HAP_DEFAULT_INSTANCE_ID) await this.exportSyncState.set({})
    await this.forgetPublishedShapes((key) => key.startsWith(`${id}:`))
    await this.pruneBridgeNames(id)
    this.ctx.logger.info('export-hap: bridge removed', {
      meta: { instanceId: id },
    })
  }

  private async persistedPairingUuids(id: string): Promise<readonly string[]> {
    const body = (await this.exposureHandle().get(id))?.data
    if (body === undefined) return []
    const uuids = new Set<string>()
    for (const e of body.devices) {
      uuids.add(accessoryUuidFor(e.mapperKind, Number.parseInt(e.deviceId, 10), id))
    }
    for (const k of body.keptPairings ?? []) {
      uuids.add(accessoryUuidFor(k.mapperKind, Number.parseInt(k.deviceId, 10), id))
    }
    return [...uuids]
  }

  /** A removed bridge's device names go too, so a bridge that reuses the id inherits none (D1049). */
  private async pruneBridgeNames(id: string): Promise<void> {
    const settings = this.ctx.settings
    if (settings === undefined) return
    const pruned = await pruneExposedNames(settings, id)
    if (pruned.length > 0) {
      this.ctx.logger.info('export-hap: removed bridge names deleted', {
        meta: { instanceId: id, devices: pruned.length },
      })
    }
  }

  /**
   * "Regenerate" (operator decision): a new setup code, every pairing of this bridge cleared and
   * the bridge republished. Every controller has to pair again; the instance and its exposed
   * devices stay.
   */
  /**
   * Wipe every pairing of a bridge, kept ones included, and forget the kept list: after this none
   * of them has state to keep. Stops the bridge first so no live accessory rewrites its blobs.
   */
  protected async wipeBridgePairings(
    inst: BridgeInstance,
    reason: string,
  ): Promise<readonly string[]> {
    const uuids = inst.pairingUuids()
    await this.stopInstance(inst.id)
    for (const uuid of uuids) clearPairingFiles(uuid, this.ctx.logger, reason)
    if ((inst.exposure.keptPairings ?? []).length > 0) {
      await this.setExposedDevices(inst, inst.exposure.devices, [])
    }
    return uuids
  }

  private regenerateBridge(instanceId: string): Promise<{ regenerated: boolean }> {
    return this.enqueue(async () => {
      const inst = this.requireBridge(instanceId)
      const uuids = await this.wipeBridgePairings(
        inst,
        `bridge ${instanceId} setup code regenerated`,
      )
      await this.requireRecords()
        .kind(hapBridgesKind)
        .patch(instanceId, { pincode: generatePincode() })
      await this.startInstance(instanceId)
      this.ctx.logger.info('export-hap: bridge setup code regenerated; pairings cleared', {
        meta: { instanceId, accessories: uuids.length },
      })
      return { regenerated: true }
    })
  }

  protected warnOnDuplicateName(inst: BridgeInstance): void {
    const key = inst.name.trim().toLowerCase()
    const others = [...this.bridges.values()].filter(
      (b) => b.id !== inst.id && b.name.trim().toLowerCase() === key,
    )
    if (others.length === 0) return
    this.ctx.logger.warn(
      'export-hap: two bridges share a name — iOS Home lists them under the same label',
      {
        meta: {
          instanceId: inst.id,
          name: inst.name,
          others: others.map((b) => b.id),
        },
      },
    )
  }

  /**
   * The instance form. The setup code and the pairing QR are NOT here: the setup block above it
   * (`buildSetupBlock`) shows them once. The code changes only through Regenerate.
   */
  protected bridgeForm(id: string | null): ConfigUISchema {
    return this.schema({
      sections: [
        {
          id: 'bridge',
          title: 'HomeKit bridge',
          titleKey: 'export-hap:exportHapAddon.bridgeForm.s_bridge.title',
          description:
            'One HomeKit bridge carries every exported device that is not a camera (switches, sensors, locks, alarm panels); each camera is published as its own accessory with the same setup code.',
          descriptionKey: 'export-hap:exportHapAddon.bridgeForm.s_bridge.description',
          fields: [
            ...(id === null
              ? []
              : [
                  {
                    type: 'addon-action-button' as const,
                    key: '__regenerate-bridge',
                    label: 'Regenerate setup code',
                    labelKey:
                      'export-hap:exportHapAddon.bridgeForm.s_bridge.__regenerate-bridge.label',
                    description:
                      'Creates a new setup code and unpairs every controller from this bridge: each iPhone, iPad and Apple TV must add it again. The bridge and its exported devices stay.',
                    descriptionKey:
                      'export-hap:exportHapAddon.bridgeForm.s_bridge.__regenerate-bridge.description',
                    addonId: EXPORT_HAP_ADDON_ID,
                    action: 'regenerateBridge',
                    buttonLabel: 'Regenerate',
                    variant: 'danger' as const,
                    paramsStatic: { instanceId: id },
                    confirmMessage:
                      'Regenerate the setup code? Every controller paired with this bridge is unpaired, its pairings are cleared and the bridge is republished. You must pair each one again with the new code.',
                  },
                ]),
          ],
        },
      ],
    })
  }

  /** Status of the bridges given: linked when any is paired, an error only for their own `problem`. */
  private statusOf(
    bridges: readonly BridgeInstance[],
    held: readonly HeldBridge[],
    problem: string | null,
  ) {
    const anyPaired = bridges.some((b) =>
      Array.from(b.exposed.values()).some((m) => accessoryPaired(m.accessory)),
    )
    const error = this.lastError ?? this.announce?.problem ?? problem ?? undefined
    const linkState: 'linked' | 'unlinked' | 'error' = error
      ? 'error'
      : anyPaired
        ? 'linked'
        : 'unlinked'
    const setup = this.withNetworkHint(
      bridges.length > 0 ? this.buildSetupBlock(bridges[0]!) : null,
    )
    const devices = new Set([
      ...bridges.flatMap((b) => [...b.exposed.keys()]),
      ...held.flatMap((b) => b.exposure.devices.map((e) => e.deviceId)),
    ])
    return {
      linkState,
      exposedDeviceCount: devices.size,
      ...(error ? { error } : {}),
      ...(setup ? { setup } : {}),
    }
  }

  /** HomeKit on every network because none was certain is worth a word, not an error. */
  private withNetworkHint(setup: ExportSetup | null): ExportSetup | null {
    const reason = this.announce?.everyNetworkReason ?? null
    if (reason === null) return setup
    const hint = `HomeKit is announced on every network of this hub: ${reason}. If the hub is on more than one network, enter the one of your home hub in the Network interface setting.`
    return { ...setup, note: setup?.note === undefined ? hint : `${hint}\n\n${setup.note}` }
  }

  /**
   * What the bridges expose by their records, while none is up because the network is not known
   * (one, or all of them with no id). Not published yet must not read as not exposed (D315).
   */
  private async heldBridges(instanceId: string | undefined): Promise<readonly HeldBridge[]> {
    const rows = (await this.requireInstances().listResolved()).filter(
      (row) => row.enabled && (instanceId === undefined || row.id === instanceId),
    )
    if (instanceId !== undefined && rows.length === 0) {
      throw new ExportInstanceUnknownError(EXPORT_HAP_ADDON_ID, instanceId)
    }
    const held: HeldBridge[] = []
    for (const row of rows) {
      const exposure = (await this.exposureHandle().get(row.id))?.data
      if (exposure !== undefined) held.push({ id: row.id, name: row.body.name, exposure })
    }
    return held
  }

  /** The bridges a read names: one, or (no id) all of them with the default first. */
  private bridgesOf(instanceId: string | undefined): readonly BridgeInstance[] {
    if (instanceId !== undefined) return [this.requireBridge(instanceId)]
    return [...this.bridges.values()].toSorted(
      (x, y) => Number(y.id === HAP_DEFAULT_INSTANCE_ID) - Number(x.id === HAP_DEFAULT_INSTANCE_ID),
    )
  }

  protected buildExportProvider(): IDeviceExportProvider {
    return {
      getStatus: async (input) => {
        const instanceId = deviceExportStatusInstanceOf(input)
        // A status read answers while the bridges wait for their network, and says why.
        if (this.heldReason !== null) {
          return this.statusOf([], await this.heldBridges(instanceId), null)
        }
        // A bridge that could not start has no runtime, and is not an unknown one.
        const down =
          instanceId !== undefined &&
          this.startFailures.has(instanceId) &&
          !this.bridges.has(instanceId)
        return this.statusOf(
          down ? [] : this.bridgesOf(instanceId),
          [],
          this.unpublishedProblem(instanceId),
        )
      },
      // A UI FILTER over `DeviceType`, and nothing else — the cap contract
      // says so and nothing enforces it on `exposeDevice`. Whether a device
      // publishes anything is decided by its bound capabilities: a camera's
      // orchestrator auto-detects motion, intercom, doorbell, PTZ and its
      // accessory children; every other type goes through the capability
      // table. See `mappers/kind.ts` for why the list stops where it does.
      listInstances: async () =>
        (await this.requireInstances().listResolved()).map((row) => ({
          instanceId: row.id,
          name: row.body.name,
          enabled: row.enabled,
          kind: 'hap-bridge',
          nameRule: HAP_NAME_RULE,
        })),
      listSupportedDeviceKinds: async ({ instanceId }) => {
        if (this.heldReason === null) this.bridgesOf(instanceId)
        return [...HAP_EXPORTABLE_DEVICE_TYPES]
      },
      listExposedDevices: async ({ instanceId }) => {
        if (this.heldReason !== null) return this.heldExposedDevices(instanceId)
        const out = []
        for (const inst of this.bridgesOf(instanceId)) {
          for (const [deviceId, m] of inst.exposed.entries()) {
            const entry = inst.exposure.devices.find((e) => e.deviceId === deviceId)
            const exposedName = await this.exposedNameOf(inst.id, deviceId)
            const setup = this.buildDeviceSetup(inst, deviceId, m)
            out.push({
              deviceId,
              ...(setup !== null ? { setup } : {}),
              exposedAs: m.accessory.displayName,
              ...(exposedName !== null ? { exposedName } : {}),
              ...(entry?.capabilities ? { capabilities: [...entry.capabilities] } : {}),
            })
          }
        }
        return out
      },
      // ── Writes run in the lifecycle queue, and find their bridge there: a bridge that is
      // restarted on another network meanwhile would be written, and published, after its end.
      exposeDevice: ({ instanceId, deviceId, capabilities, exposedName }) =>
        this.enqueueWrite('exposeDevice', deviceId, async () => {
          const inst = this.requireBridge(instanceId)
          if (exposedName !== undefined) await this.saveExposedName(inst, deviceId, exposedName)
          return this.exposeDevice(inst, deviceId, capabilities)
        }),
      setExposedName: ({ instanceId, deviceId, name, dryRun }) =>
        this.enqueueWrite('setExposedName', deviceId, async () =>
          this.setExposedName(this.requireBridge(instanceId), deviceId, name, dryRun === true),
        ),
      unexposeDevice: ({ instanceId, deviceId, forgetPairing }) =>
        this.enqueueWrite('unexposeDevice', deviceId, async () =>
          this.unexposeDevice(this.requireBridge(instanceId), deviceId, {
            caller: 'cap unexposeDevice',
            clearPairing: forgetPairing === true,
          }),
        ),
      // ── Entities beside devices (D968): actions only, as momentary switches.
      listSupportedEntityKinds: async () => ['device', 'action'],
      listExposedEntities: async ({ instanceId }) => {
        if (this.heldReason !== null) return this.heldExposedEntities(instanceId)
        const out = []
        for (const inst of this.bridgesOf(instanceId)) {
          await inst.actionExports?.reconcile()
          out.push(
            ...Array.from(inst.exposed.entries()).map(([deviceId, m]) => ({
              entity: { kind: 'device' as const, deviceId },
              exposedAs: m.accessory.displayName,
            })),
            ...(inst.actionExports?.list() ?? []),
          )
        }
        return out
      },
      exposeEntity: ({ instanceId, entity }) =>
        this.enqueueWrite('exposeEntity', deviceIdOf(entity), async () => {
          const inst = this.requireBridge(instanceId)
          if (entity.kind === 'device')
            return this.exposeDevice(
              inst,
              entity.deviceId,
              undefined,
              undefined,
              'cap exposeEntity',
            )
          if (entity.kind === 'action')
            return this.requireActionExports(inst).expose(entity.actionId)
          throw new Error('export-hap: a notification target cannot be exported to HomeKit')
        }),
      unexposeEntity: ({ instanceId, entity, forgetPairing }) =>
        this.enqueueWrite('unexposeEntity', deviceIdOf(entity), async () => {
          const inst = this.requireBridge(instanceId)
          if (entity.kind === 'device')
            return this.unexposeDevice(inst, entity.deviceId, {
              caller: 'cap unexposeEntity',
              clearPairing: forgetPairing === true,
            })
          if (entity.kind === 'action')
            return this.requireActionExports(inst).unexpose(entity.actionId)
          throw new Error('export-hap: a notification target cannot be exported to HomeKit')
        }),
      // ── DeviceSettingsContribution surface ─────────────────────────
      // The per-device methods carry no instance id (an SDK limit), so every key names its
      // bridge (`hap:<instanceId>:<deviceId>:<setting>`): one section and one switch per bridge.
      getDeviceSettingsContribution: (input) =>
        this.buildDeviceSettingsContribution(input.deviceId),
      getDeviceLiveContribution: async () => null,
      applyDeviceSettingsPatch: (input) =>
        this.enqueueWrite('applyDeviceSettingsPatch', input.deviceId, () =>
          this.applyDeviceSettingsPatch(input.deviceId, input.patch),
        ),
    }
  }

  private async heldExposedDevices(instanceId: string | undefined) {
    const out = []
    for (const held of await this.heldBridges(instanceId)) {
      for (const entry of held.exposure.devices) {
        const exposedName = await this.exposedNameOf(held.id, entry.deviceId)
        out.push({
          deviceId: entry.deviceId,
          exposedAs: entry.displayName,
          ...(exposedName !== null ? { exposedName } : {}),
          ...(entry.capabilities ? { capabilities: [...entry.capabilities] } : {}),
        })
      }
    }
    return out
  }

  private async heldExposedEntities(instanceId: string | undefined): Promise<ExposedEntity[]> {
    return (await this.heldBridges(instanceId)).flatMap((held) => [
      ...held.exposure.devices.map((e) => ({
        entity: { kind: 'device' as const, deviceId: e.deviceId },
        exposedAs: e.displayName,
      })),
      ...held.exposure.actions.map((e) => ({
        entity: { kind: 'action' as const, actionId: e.actionId },
        exposedAs: e.displayName,
      })),
    ])
  }

  // ── Identity bootstrap ─────────────────────────────────────────

  protected requireInstances(): RecordIntegrationInstances<HapBridgeBody> {
    if (this.instances === null) throw new Error('export-hap: instances are not initialised')
    return this.instances
  }

  private requireRecords(): NonNullable<typeof this.ctx.records> {
    const records = this.ctx.records
    if (records === undefined) throw new Error('export-hap: records are not available')
    return records
  }

  /** The default bridge: read its record, or mint it on a first boot with no bridge at all. */
  private async ensureDefaultBridge(): Promise<void> {
    const handle = this.requireRecords().kind(hapBridgesKind)
    const boot = await resolveDefaultBridge({
      readRecord: async () => {
        const resolved = await this.requireInstances().readResolved(HAP_DEFAULT_INSTANCE_ID)
        if (resolved === null) return { kind: 'absent' }
        return resolved.secrets === 'resolved'
          ? { kind: 'resolved', body: resolved.body }
          : { kind: 'unavailable' }
      },
      otherBridgesExist: async () =>
        (await this.requireInstances().listResolved()).some(
          (row) => row.id !== HAP_DEFAULT_INSTANCE_ID,
        ),
      putFresh: async (body) => {
        await handle.put({ id: HAP_DEFAULT_INSTANCE_ID, data: body }, { ifRev: 0 })
      },
      mint: () => ({
        name: DEFAULT_BRIDGE_NAME,
        username: generateUsername(),
        uuid: buildBridgeUuid(DEFAULT_BRIDGE_NAME),
        pincode: generatePincode(),
      }),
    })
    if (boot.kind === 'minted') {
      this.ctx.logger.info('export-hap: generated bridge identity on first boot', {
        meta: { username: boot.identity.username },
      })
    }
  }

  // ── Export setup block ──────────────────────────────────────────

  /**
   * Build the generic `device-export` `setup` block surfaced via `getStatus` and rendered by the
   * shared `DeviceExportPanel`: the BRIDGE's own `X-HM://…` pairing QR (it carries every non-camera
   * device) and the setup code as a copyable field, with a note on cameras. This is the only place
   * the edit dialog shows either. Returns `null` until the bridge has a setup code.
   */
  private buildSetupBlock(inst: BridgeInstance): ExportSetup | null {
    const setupCode = inst.pincode
    if (!setupCode) return null
    const qr = bridgeSetupUri(inst.bridgeHost, this.ctx.logger)
    return {
      ...(qr !== undefined ? { qr } : {}),
      fields: [{ label: 'Setup code', value: setupCode }],
      note: 'The QR pairs the bridge, which carries every exported device that is not a camera. HomeKit does not allow a camera on a bridge: each exported camera is published as its own accessory. Add each one in iOS Home → + → Add Accessory, by name, and enter the same setup code.',
    }
  }

  /**
   * The pairing block of ONE device published as its own accessory: that accessory's `X-HM://…`
   * URI (it bakes in the camera's category) and the bridge's shared setup code. A bridged device
   * has none of its own: the bridge's block covers it, so this returns `null`.
   */
  private buildDeviceSetup(inst: BridgeInstance, deviceId: string, m: Mapper): ExportSetup | null {
    if (inst.bridgeHost.holds(m.accessory)) return null
    const setupCode = inst.pincode
    if (!setupCode) return null
    let qr: string | undefined
    try {
      qr = m.accessory.setupURI()
    } catch (err) {
      this.ctx.logger
        .withTags({ deviceId: Number.parseInt(deviceId, 10) })
        .debug('export-hap: setupURI failed for the exposed device setup', {
          meta: { error: errMsg(err) },
        })
    }
    return {
      ...(qr ? { qr } : {}),
      fields: [{ label: 'Setup code', value: setupCode }],
    }
  }

  // ── Provider methods ────────────────────────────────────────────

  /**
   * @param settings Settings to build the accessory WITH.
   *
   * Needed because the only path a per-camera settings change takes is
   * `unexposeDevice` then `exposeDevice`, and the unexpose deletes the stored
   * entry — so `carryForward` below has nothing to carry and the accessory is
   * rebuilt on the DEFAULTS. Persisting the value afterwards is not enough:
   * the mapper, and with it the advertised resolution list, is already built.
   * Measured 2026-09-17 — the stored value read `mid` while the advertisement
   * still said `streamPreference=auto`.
   */
  protected async exposeDevice(
    inst: BridgeInstance,
    deviceId: string,
    capabilities?: readonly string[],
    settings?: ExportDeviceSettings,
    caller = 'cap exposeDevice',
  ): Promise<void> {
    const numericId = Number.parseInt(deviceId, 10)
    const log = this.ctx.logger.withTags({ deviceId: numericId })
    if (inst.exposed.has(deviceId)) {
      log.debug('export-hap: device already exposed — refreshing capabilities')
      // Idempotent re-expose: detach then re-attach so capability
      // changes flow through to the mapper.
      await this.detachMapper(inst, deviceId)
    }

    // The device's TYPE picks the accessory shape; its CAPABILITIES decide what
    // the shape publishes. `capabilities` here is the operator-supplied filter
    // on the cap method and is usually absent — it has never been the coverage
    // signal, and reading it as one is what made every device a camera.
    const summary = await this.fetchDeviceSummary(numericId)
    const mapperKind = pickMapperKind(summary?.type)
    if (!mapperKind) {
      throw new Error(
        `export-hap: device ${numericId} has type '${summary?.type ?? 'unknown'}', which HomeKit ` +
          `export does not support`,
      )
    }

    // The operator's HomeKit name for this bridge (D1049), else the device's own name. A label
    // only: the accessory UUID is derived from the device id, so a rename keeps the pairing.
    const displayName =
      (await this.exposedNameOf(inst.id, deviceId)) ?? summary?.name ?? `Device ${deviceId}`
    // A re-expose rebuilds this object and then REPLACES the stored one, so
    // anything not mentioned here is destroyed. The per-camera settings were
    // never mentioned: the operator's `streamPreference` pin was written, then
    // dropped between the write and the rebuild, and the accessory came back
    // advertising the DEFAULT. The selector only ever worked after a full
    // addon restart, when settings loaded before the first expose.
    const previous = inst.exposure.devices.find((e) => e.deviceId === deviceId)
    const rebuilt: ExposedConfigEntry = {
      deviceId,
      displayName,
      mapperKind,
      addedAt: previous?.addedAt ?? Date.now(),
      ...(capabilities ? { capabilities: [...capabilities] } : {}),
    }
    const seeded: ExposedConfigEntry = settings === undefined ? rebuilt : { ...rebuilt, settings }
    const baseEntry: ExposedConfigEntry = carryForward(seeded, previous, [
      'settings',
      'capabilities',
    ])
    let attached: { childAccessoryUuids: readonly string[] }
    try {
      attached = await this.attachMapper(inst, baseEntry)
    } catch (err) {
      // Exposed before: it stays exposed as it was asked for now, and that is what is tried again.
      if (previous !== undefined) {
        await this.keepExposed(inst, this.withSavedTelevision(inst, baseEntry))
      }
      throw err
    }
    const finalEntry: ExposedConfigEntry = {
      ...this.withSavedTelevision(inst, baseEntry),
      childAccessoryUuids: attached.childAccessoryUuids,
    }
    const next = inst.exposure.devices.filter((e) => e.deviceId !== deviceId)
    next.push(finalEntry)
    // A device whose type now maps to another shape is another accessory to iOS: the pairing kept
    // under the old shape can never come back, so it goes instead of lingering.
    const keptBefore = inst.exposure.keptPairings?.find((k) => k.deviceId === deviceId)
    if (keptBefore !== undefined && keptBefore.mapperKind !== mapperKind) {
      clearPairingFiles(
        inst.accessoryUuidOf(keptBefore.mapperKind, numericId),
        log,
        `device ${deviceId} re-exposed as ${mapperKind}, was kept as ${keptBefore.mapperKind}`,
      )
    }
    // Live again: its pairing is the live accessory's, no longer a kept leftover.
    await this.setExposedDevices(
      inst,
      next,
      withKeptPairing(inst.exposure.keptPairings, deviceId, null),
    )
    log.info('export-hap: exposed device', {
      meta: {
        instanceId: inst.id,
        caller,
        displayName,
        mapperKind,
        childCount: attached.childAccessoryUuids.length,
      },
    })
  }

  /**
   * `entry` with what a Television's build saved WHILE it was building: the entry did not exist yet
   * (a first expose, held in `pendingTelevision`), or it did and the save already landed on it.
   * Either way that is newer than the copy `entry` carried in, which would overwrite it.
   */
  private withSavedTelevision(inst: BridgeInstance, entry: ExposedConfigEntry): ExposedConfigEntry {
    const pendingKey = `${inst.id}:${entry.deviceId}`
    const television =
      this.pendingTelevision.get(pendingKey) ??
      inst.exposure.devices.find((e) => e.deviceId === entry.deviceId)?.settings?.television
    this.pendingTelevision.delete(pendingKey)
    return television === undefined
      ? entry
      : { ...entry, settings: { ...(entry.settings ?? DEFAULT_DEVICE_SETTINGS), television } }
  }

  /** Keep a device exposed that has no live accessory: its record is what the next attempt builds. */
  private keepExposed(inst: BridgeInstance, entry: ExposedConfigEntry): Promise<void> {
    return this.setExposedDevices(
      inst,
      [...inst.exposure.devices.filter((e) => e.deviceId !== entry.deviceId), entry],
      withKeptPairing(inst.exposure.keptPairings, entry.deviceId, null),
    )
  }

  private nameStore(): ExposedNameStore {
    return exposedNameStoreOf(this.ctx.settings, 'export-hap')
  }

  private async exposedNameOf(instanceId: string, deviceId: string): Promise<string | null> {
    // A failed read names nothing; the listing and the accessory keep the device name.
    const read = await this.readExposedNameState(instanceId, deviceId)
    return read.kind === 'answered' ? read.name : null
  }

  /**
   * The HomeKit name of a device on a bridge, keeping "the store did not answer" apart from
   * "no name is stored" — the reconcile must not take a failed read for a rename (D49).
   */
  private async readExposedNameState(
    instanceId: string,
    deviceId: string,
  ): Promise<ExposedNameRead> {
    const numericId = Number.parseInt(deviceId, 10)
    if (!Number.isFinite(numericId)) return { kind: 'answered', name: null }
    try {
      return {
        kind: 'answered',
        name: readExposedName(await this.nameStore().read(numericId), instanceId, hapNameValidator),
      }
    } catch (err) {
      this.ctx.logger.warn('export-hap: HomeKit name unreadable', {
        tags: { deviceId: numericId },
        meta: {
          instanceId,
          error: err instanceof Error ? err.message : String(err),
        },
      })
      return { kind: 'unreadable' }
    }
  }

  /** Validate and store the HomeKit name; a refusal throws before anything is written. */
  private async saveExposedName(
    inst: BridgeInstance,
    deviceIdStr: string,
    raw: string | null,
    dryRun = false,
  ): Promise<boolean> {
    const deviceId = Number.parseInt(deviceIdStr, 10)
    if (!Number.isFinite(deviceId))
      throw new Error(`export-hap: invalid device id '${deviceIdStr}'`)
    const saved = await saveExposedName({
      store: this.nameStore(),
      deviceId,
      instanceId: inst.id,
      raw,
      validate: hapNameValidator,
      ...(dryRun ? { dryRun: true } : {}),
    })
    if (saved.changed) {
      this.ctx.logger.info('export-hap: HomeKit name saved', {
        tags: { deviceId },
        meta: { instanceId: inst.id, name: saved.name },
      })
    }
    return saved.changed
  }

  /**
   * Rename on HomeKit (D1049). An exposed device is re-exposed in place — the same accessory
   * UUID, the pairing untouched (no unexpose, which would wipe it) — so Home shows the new name
   * on the same tile. A dry run only validates.
   */
  private async setExposedName(
    inst: BridgeInstance,
    deviceIdStr: string,
    raw: string | null,
    dryRun = false,
  ): Promise<void> {
    const changed = await this.saveExposedName(inst, deviceIdStr, raw, dryRun)
    if (changed && inst.exposed.has(deviceIdStr))
      await this.exposeDevice(inst, deviceIdStr, undefined, undefined, 'exposed name changed')
  }

  private async unexposeDevice(
    inst: BridgeInstance,
    deviceId: string,
    options: { readonly caller: string; readonly clearPairing?: boolean },
  ): Promise<void> {
    const numericId = Number.parseInt(deviceId, 10)
    const log = this.ctx.logger.withTags({ deviceId: numericId })
    // Read the entry BEFORE it is filtered out: the accessory uuid to clear
    // depends on which shape published it, and by the time the pairing wipe
    // runs both the entry and the mapper are gone.
    const keptKind = inst.exposure.keptPairings?.find((k) => k.deviceId === deviceId)?.mapperKind
    const mapperKind = inst.findEntry(numericId)?.mapperKind ?? keptKind ?? 'camera'
    await this.detachMapper(inst, deviceId)
    const next = inst.exposure.devices.filter((e) => e.deviceId !== deviceId)
    const wasExposed = next.length !== inst.exposure.devices.length
    // A plain unexpose KEEPS the pairing (planning#873): the exposed entry goes, the pairing
    // stays on disk, and it is remembered here so a Regenerate or a bridge delete still wipes it.
    const kept = withKeptPairing(
      inst.exposure.keptPairings,
      deviceId,
      options.clearPairing !== true && (wasExposed || keptKind !== undefined) ? mapperKind : null,
    )
    if (wasExposed || kept.length !== (inst.exposure.keptPairings ?? []).length) {
      await this.setExposedDevices(inst, next, kept)
    }
    // Only an explicit `clearPairing` wipes hap-nodejs's persisted pairing. The reason to wipe
    // at all: iOS's "Remove Accessory", issued while our HAP server was down, leaves the
    // `pairedClients` state on disk AND in node-persist's cache, so the next publish would
    // advertise `sf=0` and never reappear in "Add Accessory". It must NOT happen on a plain
    // unexpose or a settings change: the camera would vanish from Home and demand a new code.
    // The accessory uuid is recomputed from the device id and the kind read before the entry went.
    if (options.clearPairing === true) {
      clearPairingFiles(
        inst.accessoryUuidOf(mapperKind, numericId),
        log,
        `unexpose device ${deviceId} by ${options.caller}`,
      )
    }
    await this.forgetFingerprint(inst, numericId)
    // The build verdict was a fact about a camera HomeKit had; it is not a
    // fact about one it does not.
    this.hksvBuilds.forget(numericId)
    log.info('export-hap: unexposed device', {
      meta: {
        instanceId: inst.id,
        caller: options.caller,
        pairing: options.clearPairing === true ? 'wiped' : 'kept',
      },
    })
  }

  // ── Mapper management ───────────────────────────────────────────

  protected async attachMapper(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
  ): Promise<{ childAccessoryUuids: readonly string[] }> {
    const mapper = await this.buildMapper(inst, entry)
    // The build took long enough for its bridge to go down: publishing now would put a second
    // copy of the accessory next to the one of the bridge that replaced it.
    await this.endIfStopped(inst, entry, mapper)
    try {
      await this.retireReplaced(inst, entry.deviceId, mapper)
      // Taking the old accessory down waits too, and so does a publish: a bridge that went down
      // meanwhile, disabled or restarted, must not have this accessory on the network.
      if (!inst.stopped) await this.publishMapper(inst, entry, mapper)
    } catch (err) {
      inst.publishFailed.add(entry.deviceId)
      await this.retireMapper(inst, entry.deviceId, mapper)
      throw err
    }
    await this.endIfStopped(inst, entry, mapper)
    inst.publishFailed.delete(entry.deviceId)
    this.bootAttachWait.attached(inst.id, Number.parseInt(entry.deviceId, 10))
    await this.recordBuiltShape(inst, entry, mapper.builtFrom)
    // `childAccessoryUuids` is now vestigial — kept on the persisted
    // shape so old entries from Round 2 (when children were
    // standalone) still round-trip without a migration. Always empty
    // for fresh entries.
    return { childAccessoryUuids: [] as readonly string[] }
  }

  /** End an attach whose bridge was stopped while it waited, leaving nothing of it announced. */
  private async endIfStopped(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
    mapper: DeviceMapper,
  ): Promise<void> {
    if (!inst.stopped) return
    // an accessory this one was to replace is the stop's own to take down
    if (inst.exposed.get(entry.deviceId) === mapper) inst.exposed.delete(entry.deviceId)
    await this.retireMapper(inst, entry.deviceId, mapper)
    throw new Error(`bridge ${inst.id} was stopped while device ${entry.deviceId} was being built`)
  }

  /**
   * A rebuild replaces the live accessory: take the old one down first, so its event subscriptions
   * (the doorbell's among them) die with it and the new one is the only server under this UUID.
   */
  private async retireReplaced(
    inst: BridgeInstance,
    deviceId: string,
    mapper: DeviceMapper,
  ): Promise<void> {
    const replaced = inst.exposed.get(deviceId)
    if (replaced === undefined || replaced === mapper) return
    inst.exposed.delete(deviceId)
    await this.retireMapper(inst, deviceId, replaced)
  }

  /** Build the accessory of one exposed device (the mapper factory of its kind). */
  protected buildMapper(inst: BridgeInstance, entry: ExposedConfigEntry): Promise<DeviceMapper> {
    const factory = getMapperFactory(entry.mapperKind)
    const entrySettings = entry.settings ?? DEFAULT_DEVICE_SETTINGS
    return factory({
      ctx: this.ctx,
      deviceId: entry.deviceId,
      displayName: entry.displayName,
      options: {
        instanceId: inst.id,
        decodeMemos: this.decodeMemos,
        resolveFfmpeg: this.pinnedFfmpeg,
        hksvClipStore: this.hksvClipStore,
        // The build writes its verdict where the clip source can report it.
        noteHksvOutcome: (outcome) => {
          this.hksvBuilds.note(outcome)
        },
        television: {
          settings: entrySettings.television,
          save: (next) => this.saveTelevisionSettings(inst, entry.deviceId, next),
          requestRebuild: (reason) => {
            this.requestForcedRebuild(inst, entry.deviceId, reason)
          },
        },
        hapDeviceSettings: {
          streamPreference: entrySettings.streamPreference ?? 'auto',
          keepHomekitClips: resolveKeepHomekitClips(entrySettings),
          // Apple's new camera service, per camera. Absent means ON.
          multiTierService: resolveMultiTierService(entrySettings),
          // Absent means ON, like every other switch whose field postdates the
          // entries it governs.
          allowTranscode: entrySettings.allowTranscode !== false,
        },
      },
    })
  }

  /** Put a built accessory on the bridge (or standalone) and mark it live. */
  private async publishMapper(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
    mapper: DeviceMapper,
  ): Promise<void> {
    // A CAMERA is published STANDALONE — HomeKit cannot bridge one. Round 3
    // collapsed accessory children (siren / floodlight / spotlight) into
    // Services on this same Accessory, so `mapper.accessories` carries exactly
    // one entry: a single mDNS service / HAP port covers the whole device tree.
    //
    // Everything else goes on the BRIDGE by default — one advertisement, one
    // connection, one pairing for the whole fleet of switches, sensors, locks
    // and alarm panels. `shouldBridge` is the one place that decides, and it
    // refuses a camera whatever the entry stores. A bridge with no room falls
    // back to standalone rather than refusing the device.
    const wantsBridge = shouldBridge({
      mapperKind: entry.mapperKind,
      useBridge: entry.settings?.useBridge,
    })
    for (const accessory of mapper.accessories) {
      const bridged = wantsBridge && (await inst.bridgeHost.add(accessory))
      if (bridged) continue
      await publishStandalone(accessory, {
        pincode: inst.pincode,
        port: 0,
        bind: this.bind,
        logger: this.ctx.logger,
      })
      this.ctx.logger
        .withTags({ deviceId: Number.parseInt(entry.deviceId, 10) })
        .info('export-hap: accessory published', {
          meta: {
            instanceId: inst.id,
            pairedControllers: describeHapControllers(accessory).pairedControllers,
          },
        })
    }
    inst.exposed.set(entry.deviceId, mapper)
  }

  protected async detachMapper(inst: BridgeInstance, deviceId: string): Promise<void> {
    // Cancel any pending reconcile timer first — even when the mapper instance
    // is absent (boot reattach failed) — so a debounced reconcile can't fire
    // and republish a device we've just torn down. (Belt-and-suspenders:
    // reconcileDevice also re-checks findEntry before acting.)
    const pendingTimer = inst.pendingRebuildTimers.get(deviceId)
    if (pendingTimer) {
      clearTimeout(pendingTimer)
      inst.pendingRebuildTimers.delete(deviceId)
    }
    this.forgetDeferredRemoval(inst, deviceId)
    inst.publishFailed.delete(deviceId)
    const mapper = inst.exposed.get(deviceId)
    if (!mapper) {
      // Mapper instance gone (boot reattach failed) — nothing for the
      // bridge to remove. The persisted `childAccessoryUuids` are
      // kept for diagnostics only; HAP serialisation reuses them on
      // the next successful re-attach.
      return
    }
    inst.exposed.delete(deviceId)
    inst.builtShapes.delete(deviceId)
    await this.retireMapper(inst, deviceId, mapper)
  }

  /** Take one mapper's accessories off the network and dispose it. */
  private async retireMapper(
    inst: BridgeInstance,
    deviceId: string,
    mapper: Mapper,
  ): Promise<void> {
    for (const accessory of mapper.accessories) {
      // A BRIDGED accessory has no server of its own: taking it off the bridge
      // is the whole of the teardown, and calling `unpublish` on it would be a
      // no-op at best. Asking the bridge rather than re-deriving the decision
      // means a device whose flag changed between attach and detach is still
      // removed from wherever it actually went.
      if (inst.bridgeHost.holds(accessory)) {
        inst.bridgeHost.remove(accessory)
        continue
      }
      await unpublishAccessory(accessory, this.ctx.logger)
    }
    await mapper.dispose().catch((err: unknown) => {
      this.ctx.logger
        .withTags({ deviceId: Number.parseInt(deviceId, 10) })
        .warn('export-hap: mapper dispose failed', {
          meta: { error: errMsg(err) },
        })
    })
  }

  private requireActionExports(inst: BridgeInstance): ActionExports {
    if (inst.actionExports === null) throw new Error('export-hap: bridge is not initialised')
    return inst.actionExports
  }

  private async detachAll(inst: BridgeInstance): Promise<void> {
    const ids = Array.from(inst.exposed.keys())
    for (const id of ids) {
      await this.detachMapper(inst, id)
    }
  }

  /** Deterministic HAP accessory UUID for a device — the same one the
   *  orchestrator built it with (`mappers/kind.ts`). */
  private hapAccessoryUuid(inst: BridgeInstance, deviceId: number): string {
    return inst.accessoryUuidOf(inst.findEntry(deviceId)?.mapperKind ?? 'camera', deviceId)
  }

  /** The reconcile cache of a bridge: the default one is persisted, the others live in memory (boot re-attach seeds them). */
  protected async syncStateOf(inst: BridgeInstance): Promise<Map<number, ExportTargetEntry>> {
    return inst.id === HAP_DEFAULT_INSTANCE_ID
      ? syncStateFromJson(await this.exportSyncState.get())
      : inst.syncState
  }

  /** The persisted reconcile cache of the default bridge (store key `exportSyncState`). */
  protected readonly exportSyncState = this.state('exportSyncState', ExportSyncStateSchema, {})

  /**
   * The export fingerprint of a device: the key of the accessory shape it would
   * be built with NOW (`reconcile/accessory-shape.ts` — type, features, the
   * bound caps the mapper branches on, role, name, recording slot). Returns
   * `null` on a transient API error, a device not yet in the registry, or
   * bindings that could not be read — the caller then leaves the current
   * accessory untouched (safer than tearing it down on incomplete info).
   *
   * Gated on `device.probed`: while a device's initial feature-probe has NOT
   * completed, its FRESH shape is partial (probe-gated caps — PTZ / intercom —
   * land a few seconds later). `resolveExportFingerprint` carries the persisted
   * (last-advertised) fingerprint forward for an un-probed device so the
   * reconcile sees NO change. A brand-new un-probed device with no persisted
   * entry falls back to its fresh fingerprint (publishes once, acceptable).
   */
  protected async computeExportFingerprint(
    inst: BridgeInstance,
    deviceId: number,
  ): Promise<string | null> {
    return (await this.readCurrentShape(inst, deviceId))?.key ?? null
  }

  /** {@link computeExportFingerprint} with the shape it keys, for the reconcile's log. */
  private async readCurrentShape(
    inst: BridgeInstance,
    deviceId: number,
  ): Promise<CurrentAccessoryShape | null> {
    try {
      const device = await this.ctx.api.deviceManager.getDevice.query({
        deviceId,
      })
      if (!device) return null
      // A type that no longer maps to a mapper is not a shape to rebuild into.
      const kind = pickMapperKind(device.type)
      if (kind === null) return null
      // Fresh: the per-context binding cache is cleared by a droppable event, and a
      // shape compared against a stale binding never sees a cap grafted after boot.
      const proxy = await this.ctx.fetchDevice(deviceId, { fresh: true })
      const bound = proxy.binding?.entries.map((e) => e.capName) ?? []
      // No bindings at all is "not answered yet", never "every cap is gone":
      // rebuilding on it would strip a live accessory to nothing (D49, D315).
      if (bound.length === 0) return null
      // A television is built from the media-player binding AND the features the
      // composer writes after it (inputs, speaker). Bound with no features is the
      // gap between those two writes: the registry's `features` is the one field
      // that is empty by construction until then (`probed` is already true), and
      // publishing on it built a featureless television (D49).
      if (kind === 'television' && device.features.length === 0) return null
      const log = this.ctx.logger.withTags({ deviceId })
      const caps =
        kind === 'camera' || kind === 'television'
          ? shapeCapsFor(kind, bound)
          : shapeCapsFor('generic', await exportableCapsOf(proxy, log))
      const named = await this.readExposedNameState(inst.id, String(deviceId))
      // An unreadable name store moves nothing: the name the accessory carries stands.
      const name =
        named.kind === 'unreadable'
          ? (inst.builtShapes.get(String(deviceId))?.shape.inputs.name ??
            inst.findEntry(deviceId)?.displayName ??
            device.name ??
            `Device ${deviceId}`)
          : (named.name ?? device.name ?? `Device ${deviceId}`)
      const shape: AccessoryShape = {
        inputs: {
          kind,
          deviceType: device.type,
          features: device.features,
          caps,
          role: kind === 'generic' && typeof device.role === 'string' ? device.role : null,
          name,
        },
        // Whether the camera can be RECORDED is part of what the accessory
        // advertises: a camera whose RTSP profiles were unreadable when the
        // accessory was built was refused HKSV for ever, because nothing that
        // moved afterwards was described here (592, 2026-09-21).
        recordability: await this.readRecordabilityToken(inst, deviceId, kind, proxy),
      }
      const persisted = (await this.syncStateOf(inst)).get(deviceId)?.fingerprint
      // Absent `probed` (record from an older device-manager build) → treat as
      // not-ready → carry forward; never advertise a partial shape.
      // The gate guards the FEATURE-derived inputs only. The bound caps were just
      // read fresh, so while unprobed the key is the last-BUILT shape with the
      // fresh caps swapped in: a doorbell grafted after the boot build rebuilds.
      const built = inst.builtShapes.get(String(deviceId))
      const ready = device.probed ?? false
      const key = resolveExportFingerprint({
        ready,
        fresh: accessoryShapeKey(shape, persisted),
        // What a not-ready device carries forward: the shape it was BUILT from
        // (the persisted key when no build is known), never the feature-derived
        // inputs read now, but WITH the caps bound now.
        persisted:
          built === undefined
            ? persisted
            : accessoryShapeKey(
                {
                  ...built.shape,
                  inputs: { ...built.shape.inputs, caps: shape.inputs.caps },
                },
                persisted,
              ),
      })
      return { key, shape, featuresCompared: ready }
    } catch {
      return null
    }
  }

  /**
   * Remember the shape a live accessory was BUILT from, and persist its key as
   * the last-advertised fingerprint. The bindings and role are the build's own
   * (`builtFrom`); the name is the one the accessory carries. A registry that
   * cannot answer leaves nothing recorded: the reconcile then falls back to the
   * persisted key, as before.
   */
  private async recordBuiltShape(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
    builtFrom: DeviceMapper['builtFrom'],
  ): Promise<void> {
    const deviceId = Number.parseInt(entry.deviceId, 10)
    if (!Number.isFinite(deviceId)) return
    try {
      const device = await this.ctx.api.deviceManager.getDevice.query({
        deviceId,
      })
      if (!device) return
      const shape: AccessoryShape = {
        inputs: {
          kind: entry.mapperKind,
          deviceType: device.type,
          features: device.features,
          caps: builtFrom.caps,
          role: builtFrom.role,
          name: entry.displayName,
        },
        recordability: await this.readRecordabilityToken(
          inst,
          deviceId,
          entry.mapperKind,
          await this.ctx.fetchDevice(deviceId),
        ),
      }
      const persisted = (await this.syncStateOf(inst)).get(deviceId)?.fingerprint
      const built: BuiltAccessoryShape = {
        shape,
        key: accessoryShapeKey(shape, persisted),
      }
      inst.builtShapes.set(entry.deviceId, built)
      await this.persistFingerprint(inst, deviceId, built.key)
      await this.rememberPublishedShape(inst, deviceId, shape)
    } catch (err) {
      this.ctx.logger.withTags({ deviceId }).debug('export-hap: built shape not recorded', {
        meta: { error: errMsg(err) },
      })
    }
  }

  /**
   * The slot HKSV would record this camera from, for the fingerprint.
   *
   * `null` — do not move the fingerprint — for anything that is not a camera
   * (a switch has no recording decision, and stamping a constant on it would
   * republish every non-camera accessory once for nothing) and for a camera
   * whose profiles could not be read right now.
   */
  private async readRecordabilityToken(
    inst: BridgeInstance,
    deviceId: number,
    kind: MapperKind,
    proxy: DeviceProxy,
  ): Promise<string | null> {
    if (kind !== 'camera') return null
    try {
      const entries = await proxy.cameraStreams?.getProfileRtspEntries({})
      return recordabilityTokenFor({
        allowTranscode: inst.findEntry(deviceId)?.settings?.allowTranscode !== false,
        entries: entries ?? null,
      })
    } catch {
      return null
    }
  }

  /** The shape every exposed accessory was last published with (store key `lastPublishedShapes`). */
  protected readonly lastPublishedShapes = this.state(
    'lastPublishedShapes',
    LastPublishedShapesSchema,
    {},
  )

  /** Tail of the pending `lastPublishedShapes` writes: one read-modify-write at a time, across bridges. */
  private shapeWrites: Promise<void> = Promise.resolve()

  private serialisedShapeWrite(write: () => Promise<void>): Promise<void> {
    const next = this.shapeWrites.then(write)
    this.shapeWrites = next.catch(() => undefined)
    return next
  }

  /** The shape this device's accessory was last published with; `undefined` when none is known or readable. */
  private async lastPublishedShape(
    inst: BridgeInstance,
    deviceId: number,
  ): Promise<AccessoryShape | undefined> {
    const key = publishedShapeKey(inst.id, deviceId)
    try {
      const stored = (await this.lastPublishedShapes.get())[key]
      if (stored === undefined) return undefined
      const parsed = AccessoryShapeSchema.safeParse(stored)
      if (parsed.success) return parsed.data
      this.ctx.logger
        .withTags({ deviceId })
        .warn('export-hap: last published shape dropped — the stored entry does not parse', {
          meta: { instanceId: inst.id, error: parsed.error.message },
        })
      await this.forgetPublishedShapes((candidate) => candidate === key)
      return undefined
    } catch (err) {
      this.ctx.logger
        .withTags({ deviceId })
        .debug('export-hap: last published shape unreadable', { meta: { error: errMsg(err) } })
      return undefined
    }
  }

  /** Persist the shape an accessory was just published with. Unchanged → no write. */
  private rememberPublishedShape(
    inst: BridgeInstance,
    deviceId: number,
    shape: AccessoryShape,
  ): Promise<void> {
    const key = publishedShapeKey(inst.id, deviceId)
    const next: AccessoryShape = { ...shape, inputs: normaliseShapeInputs(shape.inputs) }
    return this.serialisedShapeWrite(async () => {
      const stored = await this.lastPublishedShapes.get()
      if (JSON.stringify(stored[key]) === JSON.stringify(next)) return
      await this.lastPublishedShapes.set({ ...stored, [key]: next })
    })
  }

  /** Drop the remembered shapes `matches` selects (an unexposed device, a removed bridge). */
  private forgetPublishedShapes(matches: (key: string) => boolean): Promise<void> {
    return this.serialisedShapeWrite(async () => {
      const stored = await this.lastPublishedShapes.get()
      const kept = Object.fromEntries(Object.entries(stored).filter(([key]) => !matches(key)))
      if (Object.keys(kept).length === Object.keys(stored).length) return
      await this.lastPublishedShapes.set(kept)
    })
  }

  /** Tail of the pending cache writes of each bridge: a read-modify-write of one bridge never overlaps another. */
  private readonly syncWrites = new Map<string, Promise<void>>()

  /** Run one read-modify-write of a bridge's reconcile cache after the previous one finished. */
  private serialisedSyncWrite(inst: BridgeInstance, write: () => Promise<void>): Promise<void> {
    const tail = this.syncWrites.get(inst.id) ?? Promise.resolve()
    const next = tail.then(write)
    this.syncWrites.set(
      inst.id,
      next.catch(() => undefined),
    )
    return next
  }

  /** Persist a device's current export fingerprint into `exportSyncState`
   *  (best-effort; called after a successful attach). Serialised per bridge, so two attaches
   *  finishing together cannot each write back a cache that lacks the other's entry. */
  protected persistFingerprint(
    inst: BridgeInstance,
    deviceId: number,
    fingerprint: string,
  ): Promise<void> {
    return this.serialisedSyncWrite(inst, async () => {
      const state = await this.syncStateOf(inst)
      state.set(deviceId, {
        fingerprint,
        externalIds: [this.hapAccessoryUuid(inst, deviceId)],
      })
      if (inst.id === HAP_DEFAULT_INSTANCE_ID) {
        await this.exportSyncState.set(syncStateToJson(state))
      }
    })
  }

  /** Drop a device's `exportSyncState` entry (on unexpose). Serialised with the writes above. */
  private async forgetFingerprint(inst: BridgeInstance, deviceId: number): Promise<void> {
    const shapeKey = publishedShapeKey(inst.id, deviceId)
    await this.forgetPublishedShapes((key) => key === shapeKey)
    await this.serialisedSyncWrite(inst, async () => {
      const state = await this.syncStateOf(inst)
      if (!state.has(deviceId)) return
      state.delete(deviceId)
      if (inst.id === HAP_DEFAULT_INSTANCE_ID) {
        await this.exportSyncState.set(syncStateToJson(state))
      }
    })
  }

  /**
   * Subscribe to a device-lifecycle event category and reconcile the exposed
   * device whose id the event carries. Debounced 500 ms per device so a boot
   * burst (across both subscribed categories) collapses to one reconcile. The
   * per-device `device.probed` gate in `computeExportFingerprint` decides
   * whether the reconcile actually rebuilds anything. Shared by the two
   * triggers below.
   */
  /**
   * The clips location moved. A DOORBELL, not a payload: the event names which
   * row changed and the re-read is the authority (`StorageLocationsChangedPayload`
   * says so itself). Dropping the mirror is all this does — the next clip
   * resolves it again, and a missed event self-heals on the revalidation
   * window, so nothing here gates on a fallible read (D49).
   */
  private subscribeStorageLocationsForClips(): void {
    const unsubscribe = this.ctx.eventBus.subscribe(
      { category: EventCategory.StorageLocationsChanged },
      () => {
        this.hksvClipLocation?.invalidate()
      },
    )
    this.ctx.addDisposer(async () => {
      unsubscribe()
    })
  }

  private subscribeDeviceLifecycleForReconcile(category: EventCategory): void {
    const unsubscribe = this.ctx.eventBus.subscribe({ category }, (event) => {
      const data = event.data as { deviceId?: unknown } | null
      const deviceIdNumeric = typeof data?.deviceId === 'number' ? data.deviceId : null
      if (deviceIdNumeric === null) return
      const deviceId = String(deviceIdNumeric)
      for (const inst of this.bridges.values()) {
        if (!inst.findEntry(deviceIdNumeric)) continue // not exposed on this bridge
        const existing = inst.pendingRebuildTimers.get(deviceId)
        if (existing) clearTimeout(existing)
        const timer = setTimeout(() => {
          inst.pendingRebuildTimers.delete(deviceId)
          this.runReconcile(inst, deviceId)
        }, 500)
        if (typeof timer.unref === 'function') timer.unref()
        inst.pendingRebuildTimers.set(deviceId, timer)
      }
    })
    // This disposer owns ONLY its own subscription; each bridge clears its
    // rebuild timers when it stops (`stopInstance`).
    this.ctx.addDisposer(async () => {
      unsubscribe()
    })
  }

  /**
   * Subscribe to `DeviceProvisioned` and reconcile an exposed device whenever
   * its persisted export shape changes. `DeviceProvisioned` is gated by
   * device-manager (fires ONLY on first registration or a real fingerprint
   * change), so this replaces the chatty per-cap `DeviceBindingsChanged`
   * subscription — an unchanged restart no longer rebuilds any accessory.
   * Covers a genuine shape change after the probe.
   */
  private subscribeDeviceProvisionedForReconcile(): void {
    this.subscribeDeviceLifecycleForReconcile(EventCategory.DeviceProvisioned)
  }

  /**
   * Every device change that can move an accessory's SHAPE reconciles it; the
   * shape key (`reconcile/accessory-shape.ts`) then decides, so an event that
   * moved nothing rebuilds nothing.
   *   - `DeviceProvisioned` / `DeviceReady`: features and the probe gate;
   *   - `DeviceBindingsChanged`: a cap bound or unbound — the doorbell a
   *     composition block grafts after the boot built the accessory;
   *   - `DeviceMetaChanged`: a rename or a role change.
   * `DeviceStateChanged` is NOT here: it carries runtime slices, and no slice
   * is a shape input.
   */
  protected subscribeDeviceChangesForReconcile(): void {
    this.subscribeDeviceProvisionedForReconcile()
    this.subscribeDeviceReadyForReconcile()
    this.subscribeDeviceLifecycleForReconcile(EventCategory.DeviceBindingsChanged)
    this.subscribeDeviceLifecycleForReconcile(EventCategory.DeviceMetaChanged)
  }

  /**
   * Subscribe to `DeviceReady` — fired once a device's initial feature-probe
   * completes — and reconcile. This is the CLEAN post-probe trigger: by the
   * time it fires, `device.probed` has flipped true, so the reconcile builds
   * the device's now-full (no longer carried-forward) shape.
   */
  protected subscribeDeviceReadyForReconcile(): void {
    this.subscribeDeviceLifecycleForReconcile(EventCategory.DeviceReady)
  }

  /**
   * Run {@link reconcileDevice} for one device, one at a time. A change that
   * lands while one runs is not dropped and does not start a second, overlapping
   * rebuild: it marks the running one to go again, which then reads the latest
   * state. Two overlapping rebuilds left two live accessories under one UUID.
   */
  private runReconcile(inst: BridgeInstance, deviceId: string): void {
    const running = inst.reconcileFlights.get(deviceId)
    if (running !== undefined) {
      running.rerun = true
      return
    }
    void this.runFlight(inst, deviceId, () => this.reconcileDevice(inst, deviceId)).finally(() =>
      this.reportUnpublished(),
    )
  }

  /** The one build of a device at a time; a change that lands meanwhile is reconciled after it. */
  private async runFlight(
    inst: BridgeInstance,
    deviceId: string,
    first: () => Promise<void>,
  ): Promise<void> {
    const flight = { rerun: false }
    inst.reconcileFlights.set(deviceId, flight)
    try {
      await first()
      while (flight.rerun) {
        flight.rerun = false
        await this.reconcileDevice(inst, deviceId)
      }
    } finally {
      inst.reconcileFlights.delete(deviceId)
    }
  }

  /**
   * Rebuild a live accessory whose shape KEY did not move: a Television whose resolved key set
   * changed offers other controls, and a controller only sees that on a rebuilt accessory.
   * Serialised with the reconcile, like any shape change.
   */
  protected requestForcedRebuild(inst: BridgeInstance, deviceId: string, reason: string): void {
    const log = this.ctx.logger.withTags({ deviceId: Number.parseInt(deviceId, 10) })
    const gate = inst.forcedRebuildGates.get(deviceId)
    const now = Date.now()
    if (gate?.timer != null) {
      log.info('export-hap: accessory rebuild coalesced into the one already waiting', {
        meta: { reason },
      })
      return
    }
    const waitMs = gate === undefined ? 0 : gate.lastAt + FORCED_REBUILD_MIN_INTERVAL_MS - now
    if (waitMs > 0) {
      log.info('export-hap: accessory rebuild deferred to the end of its minimum interval', {
        meta: { reason, waitMs },
      })
      const timer = setTimeout(() => {
        inst.forcedRebuildGates.set(deviceId, { lastAt: Date.now(), timer: null })
        this.startForcedRebuild(inst, deviceId, reason)
      }, waitMs)
      if (typeof timer.unref === 'function') timer.unref()
      inst.forcedRebuildGates.set(deviceId, { lastAt: gate?.lastAt ?? now, timer })
      return
    }
    inst.forcedRebuildGates.set(deviceId, { lastAt: now, timer: null })
    this.startForcedRebuild(inst, deviceId, reason)
  }

  private startForcedRebuild(inst: BridgeInstance, deviceId: string, reason: string): void {
    this.ctx.logger
      .withTags({ deviceId: Number.parseInt(deviceId, 10) })
      .info('export-hap: accessory rebuild requested by its builder', { meta: { reason } })
    inst.forcedRebuilds.add(deviceId)
    this.runReconcile(inst, deviceId)
  }

  /**
   * Reconcile one exposed device against the shape its live accessory was
   * BUILT from (`inst.builtShapes`; the persisted key when nothing was recorded).
   *   - shape unchanged → no-op (the storm-killer: a respawn's binding churn
   *     that leaves every shape input alone rebuilds nothing),
   *   - exposed but not attached (boot re-attach failed) → attach,
   *   - shape changed → re-expose in place: the same accessory UUID (the
   *     pairing and the Home tile survive), rebuilt from the current inputs,
   *     with the inputs that moved named on the log line.
   * Errors are logged and swallowed — a failed reconcile leaves the prior
   * accessory up, which is strictly better than removing it.
   */
  protected async reconcileDevice(inst: BridgeInstance, deviceId: string): Promise<void> {
    const numericId = Number.parseInt(deviceId, 10)
    if (!Number.isFinite(numericId)) return
    const entry = inst.findEntry(numericId)
    if (!entry) {
      this.forgetDeferredRemoval(inst, deviceId)
      return
    }
    const log = this.ctx.logger.withTags({ deviceId: numericId })

    const current = await this.readCurrentShape(inst, numericId)
    if (current === null) {
      if (await this.extendHeldPublish(inst, entry, log)) return
      log.debug('export-hap: reconcile skipped — shape unavailable (transient)')
      return
    }
    const built = inst.builtShapes.get(deviceId)
    if (!inst.exposed.has(deviceId) && built === undefined) {
      inst.forcedRebuilds.delete(deviceId)
      await this.publishUnbuilt(inst, entry, current, log)
      return
    }
    const builtKey = built?.key ?? (await this.syncStateOf(inst)).get(numericId)?.fingerprint
    const forced = inst.forcedRebuilds.delete(deviceId)

    if (builtKey === current.key && !forced) {
      this.cancelDeferredRemoval(inst, deviceId, log)
      if (!inst.exposed.has(deviceId)) {
        // Exposed in config but not attached (boot re-attach failed earlier) —
        // attach now; shape is unchanged so this is a first publish, not churn.
        try {
          await this.attachMapper(inst, entry)
          await this.dropIfUnexposed(inst, deviceId)
        } catch (err) {
          log.warn('export-hap: reconcile attach failed', {
            meta: { error: errMsg(err) },
          })
        }
      } else {
        log.debug('export-hap: reconcile — shape unchanged, no rebuild', {
          meta: { hashPrefix: current.key.slice(0, 12) },
        })
      }
      return
    }

    const removals =
      built === undefined
        ? []
        : shapeRemovals(built.shape, current.shape, { featuresCompared: current.featuresCompared })
    if (!this.removalsConfirmed(inst, deviceId, removals, log)) return

    const changed =
      built === undefined
        ? ['no built shape recorded — compared with the persisted key']
        : describeShapeChange(built.shape, current.shape)
    log.info('export-hap: rebuilding accessory — shape changed', {
      meta: {
        changed: changed.length === 0 && forced ? 'requested by its builder' : changed.join('; '),
        from: builtKey?.slice(0, 12) ?? 'none',
        to: current.key.slice(0, 12),
      },
    })
    try {
      await this.rebuildInPlace(inst, entry, current.shape.inputs.name)
    } catch (err) {
      log.warn('export-hap: reconcile rebuild failed', {
        meta: { error: errMsg(err) },
      })
    }
  }

  /**
   * Publish an exposed device that has no accessory in this process: the start
   * held it, its attach failed, or it had nothing to build from yet. There is no
   * live accessory to preserve, so this is a publish from the current shape, not
   * a rebuild in place — but HomeKit still holds the accessory published before
   * the restart, so what that one had and this shape lacks is confirmed first,
   * exactly as for a live one.
   */
  private async publishUnbuilt(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
    current: CurrentAccessoryShape,
    log: IScopedLogger,
  ): Promise<void> {
    // A bridged accessory is never held (see `startPublishHeld`).
    const last = ridesBridge(entry)
      ? undefined
      : await this.lastPublishedShape(inst, Number.parseInt(entry.deviceId, 10))
    const missing =
      last === undefined
        ? []
        : shapeRemovals(last, current.shape, {
            featuresCompared: current.featuresCompared,
            unbuilt: true,
          })
    if (!this.removalsConfirmed(inst, entry.deviceId, missing, log, 'unbuilt')) return
    if (!this.stillRunning(inst, log)) return
    const changed = last === undefined ? [] : describeShapeChange(last, current.shape)
    if (changed.length > 0) {
      log.info('export-hap: publishing accessory — shape changed since it was last published', {
        meta: { changed: changed.join('; '), to: current.key.slice(0, 12) },
      })
    }
    if (await this.attachUnbuilt(inst, entry, log)) return
    // A publish that was held has no event owed to it: it tries again itself.
    if (missing.length > 0) this.retryHeldPublish(inst, entry.deviceId, missing, log)
  }

  /** Attach a device that has no accessory. False when the attach failed (logged). */
  private async attachUnbuilt(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
    log: IScopedLogger,
  ): Promise<boolean> {
    try {
      await this.attachMapper(inst, entry)
      await this.dropIfUnexposed(inst, entry.deviceId)
      return true
    } catch (err) {
      log.warn('export-hap: reconcile attach failed', {
        meta: { error: errMsg(err) },
      })
      return false
    }
  }

  /**
   * Whether `inst` is still the runtime of its bridge. A reconcile in flight
   * when the bridge stops (or restarts as a new instance) must not open a
   * window, extend a hold or attach on the one that was torn down: its
   * accessory would be published next to the new instance's copy.
   */
  private stillRunning(inst: BridgeInstance, log: IScopedLogger): boolean {
    if (this.bridges.get(inst.id) === inst) return true
    log.info('export-hap: reconcile dropped — its bridge was stopped while it ran', {
      meta: { instanceId: inst.id },
    })
    return false
  }

  /** The publish that ended a hold failed: one more window, at the bound, tries it again. */
  private retryHeldPublish(
    inst: BridgeInstance,
    deviceId: string,
    missing: readonly string[],
    log: IScopedLogger,
  ): void {
    if (!this.stillRunning(inst, log)) return
    this.openRemovalWindow(inst, deviceId, missing, PUBLISH_HOLD_MAX_WINDOWS)
    log.warn('export-hap: publish after a hold failed — trying again after one more window', {
      meta: { missing: missing.join('; '), retryInMs: SHAPE_REMOVAL_CONFIRM_MS },
    })
  }

  /**
   * The confirming read of a HELD publish found no shape at all. Nothing else
   * would run this device again — no accessory, no event owed — so the hold
   * opens another window itself, and after `PUBLISH_HOLD_MAX_WINDOWS` it
   * publishes what is readable: an accessory late and thin beats none.
   * Returns false when this device is not a held publish at its confirming read.
   */
  private async extendHeldPublish(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
    log: IScopedLogger,
  ): Promise<boolean> {
    const deviceId = entry.deviceId
    const pending = inst.deferredRemovals.get(deviceId)
    if (pending === undefined || !pending.due) return false
    // A live accessory stays up while its shape is unreadable: nothing to bound.
    if (inst.exposed.has(deviceId) || inst.builtShapes.has(deviceId)) return false
    if (!this.stillRunning(inst, log)) return true
    if (pending.windows >= PUBLISH_HOLD_MAX_WINDOWS) {
      this.forgetDeferredRemoval(inst, deviceId)
      this.logHoldEnded(log, pending.removals, pending.windows)
      if (!(await this.attachUnbuilt(inst, entry, log)))
        this.retryHeldPublish(inst, deviceId, pending.removals, log)
      return true
    }
    this.openRemovalWindow(inst, deviceId, pending.removals, pending.windows + 1)
    log.info('export-hap: publish hold extended — the shape is unreadable at the confirming read', {
      meta: {
        missing: pending.removals.join('; '),
        window: pending.windows + 1,
        of: PUBLISH_HOLD_MAX_WINDOWS,
        confirmInMs: SHAPE_REMOVAL_CONFIRM_MS,
      },
    })
    return true
  }

  private logHoldEnded(log: IScopedLogger, missing: readonly string[], windows: number): void {
    log.warn('export-hap: publish hold ended — still incomplete, publishing what is readable', {
      meta: { missing: missing.join('; '), waitedMs: windows * SHAPE_REMOVAL_CONFIRM_MS },
    })
  }

  /** Start one confirmation window for a device: its end runs the confirming reconcile. */
  private openRemovalWindow(
    inst: BridgeInstance,
    deviceId: string,
    removals: readonly string[],
    windows: number,
  ): void {
    const timer = setTimeout(() => {
      const waiting = inst.deferredRemovals.get(deviceId)
      if (waiting === undefined) return
      if (this.bridges.get(inst.id) !== inst) {
        inst.deferredRemovals.delete(deviceId)
        return
      }
      inst.deferredRemovals.set(deviceId, { ...waiting, due: true })
      this.runReconcile(inst, deviceId)
    }, SHAPE_REMOVAL_CONFIRM_MS)
    if (typeof timer.unref === 'function') timer.unref()
    inst.deferredRemovals.set(deviceId, { removals, timer, due: false, windows })
  }

  /**
   * Whether a shape change may rebuild NOW. A change that removes nothing may.
   * One that takes a feature or a bound cap off the accessory is confirmed by a
   * second read `SHAPE_REMOVAL_CONFIRM_MS` after the first (D49): a grafted cap
   * disappears for about a minute at every hub or composer restart, and
   * rebuilding on the first sight dropped the Doorbell service of a paired
   * accessory and restored it a minute later (planning#754). The window starts
   * at the first observation and later churn does not restart it; a change that
   * also ADDS something waits with its removal, because a build cannot keep a
   * cap that is not bound.
   */
  private removalsConfirmed(
    inst: BridgeInstance,
    deviceId: string,
    removals: readonly string[],
    log: IScopedLogger,
    holding: 'live' | 'unbuilt' = 'live',
  ): boolean {
    if (!this.stillRunning(inst, log)) return false
    const pending = inst.deferredRemovals.get(deviceId)
    if (removals.length === 0) {
      // What was missing is back, and the shape moved for another reason.
      this.cancelDeferredRemoval(inst, deviceId, log)
      return true
    }
    if (pending !== undefined && !pending.due) return false
    const unseen = removals.filter((removal) => !pending?.removals.includes(removal))
    if (pending !== undefined && unseen.length === 0) {
      inst.deferredRemovals.delete(deviceId)
      log.info('export-hap: shape removal confirmed — still gone at the second read', {
        meta: { removed: removals.join('; '), waitedMs: SHAPE_REMOVAL_CONFIRM_MS },
      })
      return true
    }
    // First sight — or the window ended on a removal it never observed. A held
    // publish does not chase a shape that keeps moving past its bound.
    if (
      holding === 'unbuilt' &&
      pending !== undefined &&
      pending.windows >= PUBLISH_HOLD_MAX_WINDOWS
    ) {
      this.forgetDeferredRemoval(inst, deviceId)
      this.logHoldEnded(log, removals, pending.windows)
      return true
    }
    this.openRemovalWindow(inst, deviceId, removals, (pending?.windows ?? 0) + 1)
    log.info(
      holding === 'live'
        ? 'export-hap: shape removal deferred — accessory kept until a second read'
        : 'export-hap: publish held — the shape lacks what the last published accessory had, waiting for it or for a second read',
      { meta: { removed: removals.join('; '), confirmInMs: SHAPE_REMOVAL_CONFIRM_MS } },
    )
    return false
  }

  /** The shape is whole again: a removal that was waiting is dropped, and said so. */
  private cancelDeferredRemoval(inst: BridgeInstance, deviceId: string, log: IScopedLogger): void {
    const pending = inst.deferredRemovals.get(deviceId)
    if (pending === undefined) return
    this.forgetDeferredRemoval(inst, deviceId)
    log.info('export-hap: shape removal cancelled — back before the second read, no rebuild', {
      meta: { removed: pending.removals.join('; ') },
    })
  }

  /** Drop a waiting removal with its timer (the accessory is going away, or it resolved). */
  private forgetDeferredRemoval(inst: BridgeInstance, deviceId: string): void {
    const pending = inst.deferredRemovals.get(deviceId)
    if (pending === undefined) return
    clearTimeout(pending.timer)
    inst.deferredRemovals.delete(deviceId)
  }

  /**
   * Rebuild a live accessory under the same UUID (the pairing and the Home tile
   * survive): the new one replaces the old in `publishMapper`. Only the name
   * is written back to the exposure, and only onto an entry that still exists
   * when the build is done — the operator may have unexposed the device while
   * it was building, and a reconcile must never expose it again.
   */
  private async rebuildInPlace(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
    name: string,
  ): Promise<void> {
    const next: ExposedConfigEntry =
      entry.displayName === name ? entry : { ...entry, displayName: name }
    const saveName = async () => {
      if (next === entry) return
      await this.setExposedDevices(
        inst,
        inst.exposure.devices.map((e) =>
          e.deviceId === entry.deviceId ? { ...e, displayName: name } : e,
        ),
      )
    }
    try {
      await this.attachMapper(inst, next)
    } catch (err) {
      // The next attempt builds from the record, and must not bring the old name back.
      await saveName()
      throw err
    }
    if (await this.dropIfUnexposed(inst, entry.deviceId)) return
    await saveName()
  }

  /** After a reconcile's build: a device unexposed meanwhile is taken down again. */
  private async dropIfUnexposed(inst: BridgeInstance, deviceId: string): Promise<boolean> {
    const numericId = Number.parseInt(deviceId, 10)
    if (inst.findEntry(numericId) !== null) return false
    this.ctx.logger
      .withTags({ deviceId: numericId })
      .info('export-hap: device unexposed during its rebuild — taken down again')
    await this.detachMapper(inst, deviceId)
    await this.forgetFingerprint(inst, numericId)
    return true
  }

  /**
   * The device's name and type, or `null` when the registry cannot answer.
   *
   * `null` is NOT "no such device" — it also covers a transient API failure,
   * and every caller treats it as "keep doing what was already being done"
   * rather than re-shaping an exposed accessory on incomplete information.
   */
  protected async fetchDeviceSummary(deviceId: number): Promise<DeviceSummary | null> {
    if (!Number.isFinite(deviceId)) return null
    try {
      const api: DeviceManagerApi = this.ctx.api
      const device = await api.deviceManager?.getDevice.query({ deviceId })
      if (!device) return null
      return { name: device.name, type: device.type }
    } catch (err) {
      this.ctx.logger.withTags({ deviceId }).debug('export-hap: deviceManager.getDevice failed', {
        meta: { error: errMsg(err) },
      })
      return null
    }
  }

  /**
   * Which accessory shape this device would get, or `null` for "no Export tab".
   *
   * Two questions, in this order, because they fail differently:
   *  1. the TYPE — a type with no orchestrator is refused outright;
   *  2. for a non-camera, the CAPABILITIES — a device carrying nothing the
   *     table maps would publish an accessory that pairs and does nothing, and
   *     the operator cannot tell that from a broken integration.
   *
   * A camera skips (2): the camera orchestrator has always published on type
   * alone, and adding a cap gate here would be a new way for an existing camera
   * to lose its Export tab. A registry that cannot answer at all also resolves
   * to `camera`, which is what every persisted entry predating this method
   * carries.
   */
  private async resolveExportKind(deviceId: number): Promise<MapperKind | null> {
    const summary = await this.fetchDeviceSummary(deviceId)
    const kind = pickMapperKind(summary?.type)
    if (kind === null) return null
    if (kind === 'camera' || kind === 'television') return kind

    try {
      const proxy = await this.ctx.fetchDevice(deviceId)
      const capNames = await exportableCapsOf(proxy, this.ctx.logger.withTags({ deviceId }))
      if (rowsForCaps(capNames).length > 0) return 'generic'
      this.ctx.logger.withTags({ deviceId }).debug('export-hap: no Export tab — no mapped caps', {
        meta: {
          type: summary?.type,
          caps: [...capNames].toSorted().join(','),
        },
      })
      return null
    } catch (err) {
      this.ctx.logger
        .withTags({ deviceId })
        .debug('export-hap: no Export tab — capability read failed', {
          meta: { type: summary?.type, error: errMsg(err) },
        })
      return null
    }
  }

  // ── Settings UI ─────────────────────────────────────────────────

  /** The one declaration of the bind-interface field: a fact of one node. */
  private interfaceNameField() {
    return this.field({
      type: 'text',
      key: 'interfaceName',
      perNode: true,
      label: 'Network interface',
      labelKey: 'export-hap:exportHapAddon.interfaceNameField.interfaceName.label',
      description:
        'Optional. Announce HomeKit only on this network interface of the hub (e.g. "eth0"). Leave blank for automatic: the network of the hub\'s internal address (System → Network) when it is certain, otherwise every network. Enter :: to announce on every network.',
      descriptionKey: 'export-hap:exportHapAddon.interfaceNameField.interfaceName.description',
      default: DEFAULT_CONFIG.interfaceName,
      requiresRestart: true,
      placement: { tab: 'advanced' },
    })
  }

  protected async nodeSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    return cap === 'device-export'
      ? this.schema({
          sections: [
            {
              id: 'export-hap-node',
              title: 'HomeKit Export',
              titleKey: 'export-hap:exportHapAddon.nodeSettings.s_export-hap-node.title',
              fields: [this.interfaceNameField()],
            },
          ],
        })
      : null
  }

  /** The fleet default every camera's clip retention cascades from (same key, no data move). */
  protected async deviceDefaultsSchema(cap: string): Promise<ConfigUISchema | null> {
    return cap === 'device-export'
      ? this.schema({
          sections: [
            {
              id: 'export-hap-defaults',
              title: 'HomeKit Export',
              titleKey: 'export-hap:exportHapAddon.deviceDefaults.s_export-hap-defaults.title',
              fields: [
                this.field({
                  type: 'number',
                  key: 'clipRetentionDays',
                  label: 'Keep HomeKit clips for (days)',
                  labelKey:
                    'export-hap:exportHapAddon.deviceDefaults.s_export-hap-defaults.clipRetentionDays.label',
                  description:
                    'Dominevo keeps its own copy of every clip it sends to HomeKit Secure Video — HomeKit itself never gives one back. This is the fleet default; each camera can override it, and each can switch the copies off entirely. Clips are also capped at 200 per camera, 512 MB per camera and 4 GB overall — whichever limit is reached first wins, and the log names which one.',
                  descriptionKey:
                    'export-hap:exportHapAddon.deviceDefaults.s_export-hap-defaults.clipRetentionDays.description',
                  default: DEFAULT_CONFIG.clipRetentionDays,
                  placement: { tab: 'advanced' },
                }),
              ],
            },
          ],
        })
      : null
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['device-export']
  }

  // ── Device-details contribution ─────────────────────────────────
  //
  // Each export addon contributes a per-device "Export" panel that the
  // device-details page renders inline. The panel renders for any device
  // `resolveExportKind` can build an accessory for; the streaming fields below
  // are the only camera-shaped part of it.

  private async buildDeviceSettingsContribution(
    deviceId: number,
  ): Promise<ConfigUISchemaWithValues | null> {
    const kind = await this.resolveExportKind(deviceId)
    if (kind === null) return null
    if (this.heldReason !== null) return this.buildHeldDeviceContribution(this.heldReason)
    // One section per running (= enabled) bridge, the default first: a device can be on several
    // bridges at once, each a different HomeKit accessory, and each switch speaks for one.
    const bridges = [...this.bridges.values()].toSorted(
      (x, y) => Number(y.id === HAP_DEFAULT_INSTANCE_ID) - Number(x.id === HAP_DEFAULT_INSTANCE_ID),
    )
    if (bridges.length === 0) return null
    const named = bridges.length > 1
    return {
      tabs: [EXPORT_TAB],
      sections: bridges.map((inst, index) =>
        this.buildBridgeDeviceSection(inst, deviceId, kind, named, index),
      ),
    }
  }

  /** The Export panel while no bridge is up: it is there, and says why nothing can be set. */
  private async buildHeldDeviceContribution(
    reason: string,
  ): Promise<ConfigUISchemaWithValues | null> {
    const held = await this.heldBridges(undefined)
    if (held.length === 0) return null
    return {
      tabs: [EXPORT_TAB],
      sections: held.map((bridge, index) => ({
        id: `${EXPORT_HAP_ADDON_ID}:${bridge.id}`,
        title: held.length > 1 ? `HomeKit Export — ${bridge.name}` : 'HomeKit Export',
        tab: 'export',
        columns: 1,
        order: 10 + index,
        fields: [
          {
            type: 'info' as const,
            key: `__hap-status:${bridge.id}`,
            label: 'Status',
            content: reason,
            variant: 'warning' as const,
          },
        ],
      })),
    }
  }

  /** The Export section of one bridge for one device. Every key names the bridge. */
  private buildBridgeDeviceSection(
    inst: BridgeInstance,
    deviceId: number,
    kind: MapperKind,
    named: boolean,
    index: number,
  ): ConfigSectionWithValues {
    const entry = inst.findEntry(deviceId)
    const settings = entry?.settings ?? DEFAULT_DEVICE_SETTINGS
    const enabled = entry !== null
    // Field keys are namespaced per exporter — the device-aggregate form
    // flattens fields by `key` across sections, so a generic `'enabled'`
    // / `'streamPreference'` would collide with Alexa's same-named fields.
    // Last-writer-wins meant the HomeKit switch rendered Alexa's value
    // (and HomeKit toggles routed to Alexa's writer). Namespacing keeps
    // each exporter's form state isolated. The bridge is in the key too, so two
    // bridges' sections never drive each other.
    const enabledKey = `hap:${inst.id}:${deviceId}:enabled`
    const streamPreferenceKey = `hap:${inst.id}:${deviceId}:streamPreference`
    const multiTierKey = `hap:${inst.id}:${deviceId}:multiTierService`
    const useBridgeKey = `hap:${inst.id}:${deviceId}:useBridge`
    const allowTranscodeKey = `hap:${inst.id}:${deviceId}:allowTranscode`
    const keepClipsKey = `hap:${inst.id}:${deviceId}:keepClips`
    const clipRetentionKey = `hap:${inst.id}:${deviceId}:clipRetentionDays`
    const mapper = inst.exposed.get(String(deviceId)) ?? null
    const paired = mapper ? accessoryPaired(mapper.accessory) : false
    const bridged = mapper !== null && inst.bridgeHost.holds(mapper.accessory)
    const name = entry?.displayName ?? `Device ${deviceId}`
    // A bridged device is not separately pairable: the operator adds the BRIDGE
    // once and every device on it appears. Telling them to look for this
    // device's own name in "Add Accessory" would send them hunting for a tile
    // that does not exist.
    const bridgePaired =
      inst.bridgeHost.accessory !== null ? accessoryPaired(inst.bridgeHost.accessory) : false
    const statusLabel = !enabled
      ? 'Not exposed'
      : bridged
        ? bridgePaired
          ? `On the “${inst.name}” bridge, as “${name}”`
          : `On the “${inst.name}” bridge, as “${name}” — the BRIDGE is not paired yet. In iOS Home: + → Add Accessory → “${inst.name}”, then enter setup code ${inst.pincode}. Every bridged device arrives with it.`
        : paired
          ? `Paired — exposed as “${name}”`
          : `Exposed as “${name}” — not paired yet. In iOS Home: + → Add Accessory → “${name}”, then enter setup code ${inst.pincode}.`
    // Per-camera pairing QR: read this Accessory's own `X-HM://…` URI.
    // The URI bakes in this camera's category + setupID bits, so scanning
    // it opens iOS Home's pairing prompt directly on THIS camera. We
    // intentionally surface the QR even when the accessory is already
    // paired — the URI is constant for the accessory's lifetime; iOS
    // recognises an already-known pairing and skips, while a SECOND
    // controller (e.g. a household member's iPhone) can scan the same
    // QR to be added. Renders nothing when the URI is empty (not
    // exposed yet, hap-nodejs error).
    // A BRIDGED accessory has no setup URI of its own — it is not separately
    // pairable, and the code the operator needs is the BRIDGE's. Reading the
    // accessory's own URI here produced an empty string and a QR tile that
    // rendered nothing, which reads as "pairing is broken" rather than "pair
    // the bridge once".
    const qrSource = bridged ? inst.bridgeHost.accessory : (mapper?.accessory ?? null)
    let qrValue = ''
    if (qrSource) {
      try {
        qrValue = qrSource.setupURI()
      } catch (err) {
        this.ctx.logger
          .withTags({ deviceId })
          .debug('export-hap: setupURI failed for per-device contribution', {
            meta: { error: errMsg(err) },
          })
      }
    }
    // Streaming settings exist only on the camera shape. A switch or a sensor
    // has no source stream and cannot record, and rendering the pickers anyway
    // would be two knobs that write a store nothing reads.
    // The bridge switch, for everything HomeKit lets us bridge. A camera never
    // sees it: the answer there is HomeKit's and there is nothing to choose.
    const bridgeFields = !isBridgeable(kind)
      ? []
      : [
          {
            type: 'boolean' as const,
            key: useBridgeKey,
            label: 'Export through the bridge',
            description:
              'Publish this device inside the shared Dominevo bridge — one pairing and one entry in Add Accessory for every non-camera device, instead of one each. Turning this off gives it its own advertisement. Either way the switch REBUILDS the accessory and it must be added to the Home app again.',
            style: 'switch' as const,
            value: shouldBridge({
              mapperKind: kind,
              useBridge: settings.useBridge,
            }),
            showWhen: { field: enabledKey, equals: true },
            immediate: true,
          },
        ]

    const cameraFields =
      kind !== 'camera'
        ? []
        : [
            {
              // Single source-stream picker. Pinned to the three dominevo
              // profile slots (`high`/`mid`/`low`) plus the smart-`auto`
              // fallback — NOT raw native camStream ids. The runtime
              // picker translates the choice to a broker brokerId at
              // session start; on `auto` it picks the slot closest to
              // 1080p (iOS Home's preferred resolution).
              type: 'select' as const,
              key: streamPreferenceKey,
              label: 'Source stream (HomeKit)',
              description:
                'Which dominevo profile slot HomeKit pulls. Auto = the broker picks the slot closest to 1080p at session start.',
              options: HAP_STREAM_PREFERENCE_OPTIONS,
              required: true,
              value: settings.streamPreference,
              showWhen: { field: enabledKey, equals: true },
              // Auto-save: changing the source mid-life triggers a full
              // unexpose + re-expose so iOS Home picks up the new RTSP
              // entry. Operator intent is "apply now", not "stage + save".
              immediate: true,
            },
            {
              // HomeKit Secure Video — REPORTED, never set from here.
              //
              // "Record this camera" is HomeKit's decision: iOS asks it during
              // setup and persists it on the accessory, and the prebuffer runs
              // only while that characteristic is on. A switch of ours beside
              // it was a second authority over one function (D62), and it cost
              // what D62 says: the day its default flipped, a camera kept
              // teeing clips while every surface said it had no HomeKit source.
              //
              // The cost stays on the label, because it is still the
              // operator's to understand: a camera recording here runs a
              // PERMANENT ffmpeg (0.7% of a core on the copy branch).
              type: 'info' as const,
              key: `hap:${inst.id}:${deviceId}:hksvRecordingStatus`,
              label: 'HomeKit recording (Secure Video)',
              content: describeHomekitRecording(
                readHomekitRecordingActive(inst.exposed.get(String(deviceId))?.accessories ?? []),
                this.hksvBuilds.lastFor(deviceId),
              ),
              showWhen: { field: enabledKey, equals: true },
            },
            {
              // Apple's NEW camera service (0x8031), where HEVC and 4K live.
              // The classic service this addon has always spoken carries H.264
              // and nothing else — which is why an H.265 camera is transcoded
              // from 4K HEVC down to 720p H.264 just to be shown, while an
              // H.264 one is passed through untouched.
              //
              // Per camera because the prize is per camera, and safe as a
              // default because the fallback is the CONTROLLER'S own: measured
              // 2026-09-16, iOS reads the new service and — finding it
              // unusable — opens its session on the classic one two seconds
              // later. The description says what it does TODAY rather than
              // what it will do: a switch that promises HEVC before the
              // negotiation exists is a switch that lies.
              type: 'boolean' as const,
              key: multiTierKey,
              label: 'Offer the new HomeKit camera service (HEVC / 4K)',
              description:
                'Declares Apple’s multi-tier camera service beside the classic one, advertising what this sensor can really produce. Today a controller reads it and still streams over the classic H.264 path — the negotiation is being built. Turn it off if this camera behaves oddly in iOS Home.',
              style: 'switch' as const,
              value: resolveMultiTierService(settings),
              showWhen: { field: enabledKey, equals: true },
              immediate: true,
            },
            {
              // Dominevo's own copy of what HomeKit is sent. Per camera because
              // the cost is per camera (disk plus one thumbnail ffmpeg per
              // clip), and ON by default because HKSV has no read-back: a
              // recording made while this was off is gone for good (D550).
              type: 'boolean' as const,
              key: keepClipsKey,
              label: 'Keep Dominevo copies of HomeKit clips',
              description:
                'Save a copy of every clip sent to HomeKit Secure Video, on the “HomeKit Clips” storage location. HomeKit never gives a clip back, so a recording made with this off cannot be recovered later. Off saves the disk and one thumbnail decode per clip; the HomeKit recording itself is unchanged either way.',
              style: 'switch' as const,
              value: resolveKeepHomekitClips(settings),
              showWhen: { field: enabledKey, equals: true },
              immediate: true,
            },
            {
              type: 'number' as const,
              key: clipRetentionKey,
              label: 'Keep this camera’s clips for (days)',
              description: `How long this camera’s kept clips survive before they are pruned, oldest first. Leave at ${this.config.clipRetentionDays} to follow the fleet default. The per-camera caps (200 clips, 512 MB) and the 4 GB overall cap still apply — whichever is reached first wins, and the prune log names it.`,
              value: resolveClipRetentionDays(settings, this.config.clipRetentionDays),
              showWhen: { field: keepClipsKey, equals: true },
              immediate: true,
            },
            {
              // What the operator is willing to SPEND. With it off, a session
              // HomeKit negotiated that cannot be served by a copy is refused
              // with a named reason instead of transcoded silently.
              type: 'boolean' as const,
              key: allowTranscodeKey,
              label: 'Allow transcoding for HomeKit',
              description:
                'Let the hub re-encode this camera when the resolution HomeKit negotiated cannot be served by a direct copy. Off means only a stream that can be forwarded as-is is offered — cheaper, but a session HomeKit negotiates outside what the camera publishes will be refused instead of transcoded.',
              style: 'switch' as const,
              value: settings.allowTranscode !== false,
              showWhen: { field: enabledKey, equals: true },
              immediate: true,
            },
          ]

    return {
      // `<addonId>:<instanceId>`: the derived "Name on <bridge>" field finds its section by it.
      id: `${EXPORT_HAP_ADDON_ID}:${inst.id}`,
      title: named ? `HomeKit Export — ${inst.name}` : 'HomeKit Export',
      description:
        kind === 'camera'
          ? 'Publish this camera as its own HomeKit accessory so iOS Home can pair with it.'
          : kind === 'television'
            ? 'Publish this media player as its own HomeKit Television, with a remote, inputs and volume as far as the player has them. A television paired in Home before it had sources must be removed from Home and added again to show them.'
            : 'Publish this device as its own HomeKit accessory. Its capabilities decide which controls iOS Home shows.',
      ...(kind === 'television'
        ? { descriptionKey: 'export-hap:exportHapAddon.devicePanel.television.description' }
        : {}),
      tab: 'export',
      columns: 1,
      order: 10 + index,
      fields: [
        {
          type: 'info' as const,
          key: `__hap-status:${inst.id}`,
          label: 'Status',
          content: statusLabel,
          variant: 'info' as const,
        },
        {
          type: 'qr-code' as const,
          key: `__hap-pair-qr:${inst.id}`,
          label: paired ? 'Pairing QR (already paired)' : 'Pairing QR',
          caption: paired
            ? `Already paired with at least one device. Scan from another iPhone / iPad to add it there too. Setup code: ${inst.pincode}.`
            : `Scan with the iOS Camera app to pair this accessory in HomeKit. Setup code: ${inst.pincode}.`,
          value: qrValue,
          size: 192,
          alt: `HomeKit pairing QR for ${name}`,
          showWhen: { field: enabledKey, equals: true },
        },
        {
          type: 'boolean' as const,
          key: enabledKey,
          label: 'Expose to HomeKit',
          description: 'Toggle to publish this device as a HomeKit accessory.',
          style: 'switch' as const,
          value: enabled,
          // Auto-save on click — there is no draft state to review for
          // a single toggle; the user expects the action to fire
          // immediately. The pending-edit overlay shows the new value
          // while the (slow) expose/unexpose runs server-side.
          immediate: true,
        },
        ...bridgeFields,
        ...cameraFields,
      ],
    }
  }

  /**
   * Persist a patch produced by the device-details form. Splits the
   * patch into the cap-level toggle (`enabled`) and the addon-specific
   * preferences. When `enabled` flips, runs the regular expose /
   * unexpose lifecycle; when only `streamPreference` changes on a
   * live-exposed device, we detach + re-attach the HAP mapper so the
   * RTSP source it dials is refreshed. A more surgical "swap stream
   * without re-pairing" path is feasible (StreamingDelegate would just
   * need a setter) but the unexpose + re-expose path is what iOS Home
   * already handles cleanly today — see the streamPreference-change
   * note in CLAUDE.md (Remaining work).
   */
  private async applyDeviceSettingsPatch(
    deviceId: number,
    patch: Record<string, unknown>,
  ): Promise<{ success: true }> {
    // Driven by the PATCH KEYS: each names its bridge, and only that bridge is written. A key
    // for a bridge this addon does not run is refused by name, never applied to another one.
    const instanceIds = bridgeIdsInPatch(deviceId, patch)
    if (instanceIds.length === 0) {
      // A key of the pre-bridge form (`hap:<deviceId>:<setting>`, from a tab opened before the
      // per-bridge sections) names no bridge: refuse it, never report "saved" for a no-op.
      const stale = Object.keys(patch).filter((k) => k.startsWith('hap:'))
      if (stale.length > 0) {
        throw new Error(
          `export-hap: device ${deviceId} patch names no HomeKit bridge (${stale.join(', ')}) — reload the Export tab`,
        )
      }
      this.ctx.logger.warn('export-hap: a device patch carried no HomeKit key — nothing applied', {
        tags: { deviceId },
        meta: { keys: Object.keys(patch) },
      })
      return { success: true as const }
    }
    for (const instanceId of instanceIds) this.requireBridge(instanceId)
    for (const instanceId of instanceIds) {
      await this.applyBridgeDevicePatch(this.requireBridge(instanceId), deviceId, patch)
    }
    return { success: true as const }
  }

  /** Apply the keys of ONE bridge (`hap:<inst.id>:<deviceId>:…`) to that bridge. */
  private async applyBridgeDevicePatch(
    inst: BridgeInstance,
    deviceId: number,
    patch: Record<string, unknown>,
  ): Promise<{ success: true }> {
    const deviceIdStr = String(deviceId)
    const log = this.ctx.logger.withTags({ deviceId })
    const current = inst.findEntry(deviceId)
    // Runtime truth — `inst.exposed` is populated by `attachMapper`
    // after a successful publish. A persisted entry that never made it
    // through attach (e.g. a stale legacy entry that errored at boot)
    // must be treated as NOT exposed so the next toggle-ON kicks off
    // a fresh `exposeDevice` (idempotent — overwrites the stale entry).
    // One whose publish failed is exposed and waits for its next attempt.
    const live = inst.exposed.has(deviceIdStr)
    const wasEnabled = live || this.unpublishedDevices(inst).includes(deviceIdStr)

    // ── Standard keys (enabled / streamPreference) ─────────────────
    // Both keys are namespaced per-exporter — see buildDeviceSettingsContribution.
    const enabledKey = `hap:${inst.id}:${deviceId}:enabled`
    const streamPreferenceKey = `hap:${inst.id}:${deviceId}:streamPreference`
    const useBridgeKey = `hap:${inst.id}:${deviceId}:useBridge`
    const allowTranscodeKey = `hap:${inst.id}:${deviceId}:allowTranscode`
    const multiTierKey = `hap:${inst.id}:${deviceId}:multiTierService`
    const keepClipsKey = `hap:${inst.id}:${deviceId}:keepClips`
    const clipRetentionKey = `hap:${inst.id}:${deviceId}:clipRetentionDays`
    const enabledValue = enabledKey in patch ? Boolean(patch[enabledKey]) : wasEnabled
    const streamPreferenceRaw =
      streamPreferenceKey in patch
        ? patch[streamPreferenceKey]
        : current?.settings?.streamPreference
    const streamPreference: 'auto' | string =
      typeof streamPreferenceRaw === 'string' && streamPreferenceRaw.trim().length > 0
        ? streamPreferenceRaw
        : 'auto'
    const useBridge =
      useBridgeKey in patch ? Boolean(patch[useBridgeKey]) : current?.settings?.useBridge !== false
    const allowTranscode =
      allowTranscodeKey in patch
        ? Boolean(patch[allowTranscodeKey])
        : current?.settings?.allowTranscode !== false
    // This branch was MISSING while the switch was already drawn. The operator
    // flipped it, the patch answered `{ success: true }`, and the value was
    // discarded — the read-back still said off, with no line anywhere saying
    // so. `settings-switches-write.spec.ts` now fails for any key that is
    // drawn and not written, including one nobody thought to test.
    const multiTierService =
      multiTierKey in patch
        ? Boolean(patch[multiTierKey])
        : resolveMultiTierService(current?.settings)
    const keepClips =
      keepClipsKey in patch
        ? Boolean(patch[keepClipsKey])
        : resolveKeepHomekitClips(current?.settings)
    // Resolved through the same cascade that DREW the field, so what is stored
    // is what the operator saw — a raw number here would persist an out-of-rail
    // value the reader then silently ignores.
    const clipRetentionDays =
      clipRetentionKey in patch
        ? resolveClipRetentionDays(
            {
              streamPreference,
              clipRetentionDays: Number(patch[clipRetentionKey]),
            },
            this.config.clipRetentionDays,
          )
        : resolveClipRetentionDays(current?.settings, this.config.clipRetentionDays)
    const nextSettings: ExportDeviceSettings = {
      ...(current?.settings ?? DEFAULT_DEVICE_SETTINGS),
      streamPreference,
      useBridge,
      allowTranscode,
      multiTierService,
      keepClips,
      clipRetentionDays,
    }

    if (!enabledValue) {
      // Switched off by hand: also a device that is exposed and has no accessory, or it comes back.
      if (wasEnabled || (enabledKey in patch && current !== null)) {
        await this.unexposeDevice(inst, deviceIdStr, {
          caller: 'device switch turned off',
        })
      }
      return { success: true as const }
    }

    if (!live && current !== null && enabledKey in patch) {
      // Exposed, with no accessory: the settings go first, so this build and any retry use them.
      await this.updateEntrySettings(inst, deviceIdStr, nextSettings)
      await this.exposeDevice(inst, deviceIdStr, undefined, undefined, 'device switch turned on')
      return { success: true as const }
    }

    if (!wasEnabled) {
      await this.exposeDevice(inst, deviceIdStr, undefined, undefined, 'device switch turned on')
      await this.updateEntrySettings(inst, deviceIdStr, nextSettings)
      return { success: true as const }
    }

    // Already exposed. Persist the new settings then refresh the mapper
    // if the streamPreference changed (full unexpose+re-expose for now —
    // see method header).
    const currentPref = current?.settings?.streamPreference ?? 'auto'
    // The tee is built with the delegate, so turning it on or off is a rebuild
    // — not a structural HAP change, but the factory is captured at build time
    // and a switch that only took effect after a restart would read as broken.
    const currentKeepClips = resolveKeepHomekitClips(current?.settings)
    // Whether the accessory MOVES between the bridge and its own advertisement.
    // Compared through `shouldBridge` and not on the raw field, so a camera —
    // where the field is ignored — never reads as a change and never triggers a
    // rebuild that would drop its pairing for nothing.
    const mapperKind = current?.mapperKind ?? 'generic'
    const wasBridged = shouldBridge({
      mapperKind,
      useBridge: current?.settings?.useBridge,
    })
    const willBridge = shouldBridge({ mapperKind, useBridge })
    await this.updateEntrySettings(inst, deviceIdStr, nextSettings)
    // HKSV is rebuilt for the same reason as the stream preference, and one
    // stronger: `recording` adds the CameraRecordingManagement and
    // CameraOperatingMode services and moves the MotionSensor onto the
    // controller. Both are STRUCTURAL changes — they bump `c#` — and hap-nodejs
    // freezes the advertisement when the controller is constructed, so there is
    // no in-place path. iOS may additionally need the camera removed and
    // re-added before the toggle appears; it caches aggressively.
    if (
      currentPref !== streamPreference ||
      currentKeepClips !== keepClips ||
      wasBridged !== willBridge
    ) {
      log.info('export-hap: per-camera export settings changed — refreshing accessory', {
        meta: {
          streamPreference: { from: currentPref, to: streamPreference },
          keepClips: { from: currentKeepClips, to: keepClips },
          bridged: { from: wasBridged, to: willBridge },
        },
      })
      try {
        // The pairing SURVIVES a source or HKSV change: same accessory, different
        // source, not a withdrawal. It does NOT survive a move on or off the
        // bridge — a standalone accessory and a bridged one are different
        // identities to iOS, and leaving the stale pairing blob behind is what
        // makes an accessory advertise `sf=0` and never reappear in "Add
        // Accessory". So that one case wipes it, deliberately.
        await this.unexposeDevice(inst, deviceIdStr, {
          caller: 'per-camera settings refresh',
          clearPairing: refreshWipesPairing(wasBridged, willBridge),
        })
        // The settings travel INTO the rebuild. `unexposeDevice` has just
        // deleted the stored entry, so `carryForward` inside `exposeDevice` has
        // nothing to carry and would rebuild on the DEFAULTS — which is the
        // failure `exposed-entry.spec.ts` exists for, fixed in the mechanism
        // and defeated here by the call order: the only path a settings change
        // takes is the one that destroys it.
        //
        // Applying them AFTER the expose is not enough either: the mapper, and
        // with it the advertised resolution list, is already built. Measured
        // 2026-09-17 — the stored value read `mid` while the advertisement
        // still said `streamPreference=auto`.
        await this.exposeDevice(
          inst,
          deviceIdStr,
          undefined,
          nextSettings,
          'per-camera settings refresh',
        )
      } catch (err) {
        log.warn('export-hap: failed to refresh accessory after a settings change', {
          meta: { error: errMsg(err) },
        })
        // The refresh took the entry away to put it back: a failure must not unexpose the device.
        if (current !== null && inst.findEntry(deviceId) === null) {
          await this.keepExposed(
            inst,
            this.withSavedTelevision(inst, { ...current, settings: nextSettings }),
          )
        }
      }
    }
    return { success: true as const }
  }

  /**
   * Host the clip byte + still routes, and never let a host without the
   * facility take the addon down with it: a data plane is an enhancement to an
   * addon that already works, so a failure here degrades the clip surface and
   * nothing else. It is LOGGED, because a branch that drops work silently
   * reads as "never happened".
   *
   * `viewer`, not `admin`, and NO TOKEN in either URL: the hub's
   * `/addon/<id>/<prefix>` proxy takes the session cookie, exactly as the
   * recorder's own playback plane does (D549 22).
   */
  private async serveHksvClipPlanes(): Promise<void> {
    const store = this.hksvClipStore
    if (store === null) return
    const planes = createHksvClipPlanes({
      logger: this.ctx.logger.child('hksv-clips'),
      artifactPath: (deviceId, stem, artifact) => store.artifactPath(deviceId, stem, artifact),
    })
    try {
      const media = await this.ctx.dataPlane?.serve({
        prefix: planes.mediaPrefix,
        access: 'viewer',
        deviceGate: 'videoclips',
        handler: planes.mediaHandler,
      })
      const thumb = await this.ctx.dataPlane?.serve({
        prefix: planes.thumbPrefix,
        access: 'viewer',
        deviceGate: 'videoclips',
        handler: planes.thumbHandler,
      })
      this.hksvClipPlanes = planes
      this.ctx.logger.info('export-hap: HomeKit clip data planes served', {
        meta: {
          // The CLIENT path is the hub's reverse-proxy path, never the
          // internal listener the handle reports.
          mediaPath: `/addon/${EXPORT_HAP_ADDON_ID}/${planes.mediaPrefix}`,
          thumbPath: `/addon/${EXPORT_HAP_ADDON_ID}/${planes.thumbPrefix}`,
          mediaServed: media !== undefined,
          thumbServed: thumb !== undefined,
        },
      })
    } catch (err) {
      this.ctx.logger.warn(
        'export-hap: HomeKit clip data planes failed to serve — clips will list but not play',
        { meta: { error: errMsg(err) } },
      )
    }
  }

  /**
   * The client path of one clip artifact.
   *
   * Composed from the SERVED prefixes when the planes are up, so a URL is
   * never minted for a route that does not exist; the constants are the
   * fallback for the one window between registration and `serve` returning.
   */
  private hksvClipUrl(kind: 'media' | 'thumb', deviceId: number, stem: string): string {
    const planes = this.hksvClipPlanes
    const prefix =
      kind === 'media'
        ? (planes?.mediaPrefix ?? HKSV_CLIP_MEDIA_PREFIX)
        : (planes?.thumbPrefix ?? HKSV_CLIP_THUMB_PREFIX)
    const extension = kind === 'media' ? 'mp4' : 'jpg'
    return `/addon/${EXPORT_HAP_ADDON_ID}/${prefix}/${String(deviceId)}/${stem}.${extension}`
  }

  /** The exposure record's handle: one row per bridge instance, under the instance id. */
  protected exposureHandle() {
    return this.requireRecords().kind(hapBridgeExportsKind)
  }

  /** Load a bridge's exposure record; create it empty when none exists. */
  private async loadExposure(id: string): Promise<HapBridgeExportsBody> {
    const handle = this.exposureHandle()
    const row = await handle.get(id)
    if (row !== null) return row.data
    const empty: HapBridgeExportsBody = {
      name: HAP_EXPOSURE_NAME,
      devices: [],
      actions: [],
    }
    await handle.put({ id, data: empty }, { ifRev: 0 })
    return empty
  }

  private writeExposure(inst: BridgeInstance, next: HapBridgeExportsBody): Promise<void> {
    return this.queueExposureWrite(() => this.writeExposureNow(inst, next))
  }

  /** The one place a write is made: always inside the queue. */
  protected async writeExposureNow(
    inst: BridgeInstance,
    next: HapBridgeExportsBody,
  ): Promise<void> {
    await this.exposureHandle().put({ id: inst.id, data: next })
    inst.exposure = next
  }

  /** Exposure writers run one after the other: each starts from what the previous one stored. */
  private exposureWrites: Promise<void> = Promise.resolve()

  private queueExposureWrite(write: () => Promise<void>): Promise<void> {
    const run = this.exposureWrites.then(write)
    this.exposureWrites = run.catch(() => {})
    return run
  }

  protected setExposedDevices(
    inst: BridgeInstance,
    devices: readonly ExposedConfigEntry[],
    keptPairings: readonly KeptPairing[] = inst.exposure.keptPairings ?? [],
  ): Promise<void> {
    return this.writeExposure(inst, {
      ...inst.exposure,
      devices,
      keptPairings,
    })
  }

  private setExposedActions(
    inst: BridgeInstance,
    actions: readonly ActionExportEntry[],
  ): Promise<void> {
    return this.writeExposure(inst, { ...inst.exposure, actions })
  }

  /**
   * A Television's input identifiers and the operator's choices, written back to its entry.
   * Serialised with every other exposure writer (`writeExposure`): the entry is re-read INSIDE the
   * queue, so two saves, or a save and a settings write, never overwrite each other.
   */
  protected saveTelevisionSettings(
    inst: BridgeInstance,
    deviceIdStr: string,
    television: TelevisionSettings,
  ): Promise<void> {
    return this.queueExposureWrite(async () => {
      const entry = inst.exposure.devices.find((e) => e.deviceId === deviceIdStr)
      if (entry === undefined) {
        this.pendingTelevision.set(`${inst.id}:${deviceIdStr}`, television)
        return
      }
      const next = inst.exposure.devices.map<ExposedConfigEntry>((e) =>
        e.deviceId === deviceIdStr
          ? { ...e, settings: { ...(e.settings ?? DEFAULT_DEVICE_SETTINGS), television } }
          : e,
      )
      await this.writeExposureNow(inst, {
        ...inst.exposure,
        devices: next,
      })
    })
  }

  private async updateEntrySettings(
    inst: BridgeInstance,
    deviceIdStr: string,
    settings: ExportDeviceSettings,
  ): Promise<void> {
    const next = inst.exposure.devices.map<ExposedConfigEntry>((e) =>
      e.deviceId === deviceIdStr ? { ...e, settings } : e,
    )
    await this.setExposedDevices(inst, next)
  }
}

/**
 * The bridges a device patch addresses, read from its keys (`hap:<instanceId>:<deviceId>:<setting>`),
 * in first-seen order. Keys of another device or another exporter are not this patch's.
 */
function bridgeIdsInPatch(
  deviceId: number,
  patch: Readonly<Record<string, unknown>>,
): readonly string[] {
  const ids = new Set<string>()
  for (const key of Object.keys(patch)) {
    const match = HAP_DEVICE_KEY.exec(key)
    if (match === null || match[2] !== String(deviceId)) continue
    const instanceId = match[1]
    if (instanceId !== undefined) ids.add(instanceId)
  }
  return [...ids]
}

const HAP_DEVICE_KEY = /^hap:([^:]+):(\d+):\w+$/

/** The device an entity names, for the tag of a log line. */
function deviceIdOf(entity: ExposedEntity['entity']): string | null {
  return entity.kind === 'device' ? entity.deviceId : null
}

/** Whether this entry's accessory rides the bridge and has no advertisement of its own. */
function ridesBridge(entry: ExposedConfigEntry): boolean {
  return shouldBridge({ mapperKind: entry.mapperKind, useBridge: entry.settings?.useBridge })
}

/** The `lastPublishedShapes` key of one device on one bridge. */
function publishedShapeKey(instanceId: string, deviceId: number): string {
  return `${instanceId}:${deviceId}`
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export default ExportHapAddon
