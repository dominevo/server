// Node-only utilities — kept off the root `@dominevo/types` entry so
// browser bundlers (e.g. Vite widget builds) never traverse `node:fs`,
// `node:path`, etc. Consumers that run on Node (`@dominevo/server/system`,
// `@dominevo/server/system`) import from `@dominevo/types/node`.

export type { PlatformInfo } from './deps/binary-downloader.js'
export {
  buildBinaryPath,
  downloadBinary,
  ensureBinary,
  findInPath,
  getPlatformInfo,
} from './deps/binary-downloader.js'
export { ensureFfmpeg } from './deps/ffmpeg-downloader.js'
// The framework catalogs (`caps`, `vocab`; D1112) as files of this package, hash-filtered.
// Node-only (`node:fs`). Phrases themselves are on the root and client entries.
export type {
  FrameworkCatalogUnavailable,
  LoadedFrameworkCatalog,
} from './i18n/framework-catalogs-node.js'
export {
  BUNDLED_CATALOG_DIR_NAME,
  findFrameworkCatalogDir,
  frameworkCatalogDir,
  frameworkCatalogDropped,
  frameworkCatalogUnavailable,
  frameworkCatalogLookup,
  loadFrameworkCatalog,
} from './i18n/framework-catalogs-node.js'
export {
  ADDON_CATALOG_TTL_MS,
  catalogNamespaceOf,
  installedAddonsDir,
  installedCatalogLookup,
  readAddonCatalogFile,
  resetInstalledAddonCatalogsForTests,
} from './i18n/addon-catalogs-node.js'
export type { AddonCatalogRead } from './i18n/addon-catalogs-node.js'
export type { Phrase } from './i18n/phrase.js'
export { FRAMEWORK_CATALOG_NAMESPACES, englishLookup, phraseText } from './i18n/phrase.js'
export { sourceHash } from './i18n/source-hash.js'
export {
  clearFrameworkStore,
  frameworkStoreLookup,
  installFrameworkCatalog,
} from './i18n/framework-store.js'
// The one place a secret-bearing file is restricted to its owner on every OS:
// chmod 0600 on POSIX, an owner+SYSTEM icacls ACL on Windows.
export type { OwnerOnlyDeps } from './util/owner-only-file.js'
export {
  icaclsArgs,
  mkdirOwnerOnlySync,
  OwnerOnlyError,
  restrictDirToOwnerSync,
  restrictFileToOwnerSync,
  writeOwnerOnlyFileSync,
} from './util/owner-only-file.js'
// The memory the process may really use (machine total vs container hard limit).
// Anything that SIZES from memory reads it here, never from `os.totalmem()`.
export type {
  MemoryLimitState,
  UsableMemory,
  UsableMemoryDecidedBy,
  UsableMemoryDeps,
  UsableMemoryLogMeta,
  UsableMemoryReader,
  UsableMemoryReaderOptions,
  UsableMemoryWarn,
} from './util/usable-memory.js'
export {
  createUsableMemoryReader,
  readUsableMemory,
  usableMemoryLogMeta,
} from './util/usable-memory.js'
export {
  FFMPEG_RELEASE,
  getFfmpegArtifact,
  getFfmpegDownloadUrl,
} from './deps/ffmpeg-artifacts.js'
// Node-only by nature: it SPAWNS the binary to ask what it can do. Exported
// here rather than from the browser-facing barrel, where it would drag
// `node:child_process` into every bundle that imports a type.
export {
  probeFfmpegBinary,
  parseFfmpegCapabilities,
  type FfmpegBinaryCapabilities,
} from './ffmpeg/binary-capabilities.js'
export {
  ensurePython,
  getPythonDownloadUrl,
  installPythonPackages,
  installPythonRequirements,
  PYTHON_VERSION,
  type InstallRequirementsOptions,
} from './deps/python-downloader.js'
// The Coral delegate (libedgetpu): which file a node loads, and the pinned
// per-OS set the deps downloader stages (zstd .deb payloads read in-process).
export {
  chooseEdgetpuDelegate,
  declaresEdgetpuDelegate,
  EDGETPU_DELEGATE_DIRECTIVE,
  EDGETPU_DELEGATE_RELEASE,
  EDGETPU_LIB_ENV,
  edgetpuDelegateFileName,
  edgetpuLibDir,
  ensureEdgetpuDelegate,
  getEdgetpuDelegateArtifact,
  LEGACY_EDGETPU_LIB,
  nodeDataRootFromEnv,
  type EdgetpuDelegateArtifact,
  type EdgetpuDelegateChoice,
  type EdgetpuDelegateLookup,
  type EdgetpuDelegateOrigin,
  type EdgetpuDelegateResult,
  type EdgetpuStagedFile,
  type EnsureEdgetpuDelegateOptions,
} from './deps/edgetpu-delegate.js'
export {
  debDataMember,
  extractDebPayload,
  installLibraryFromDeb,
  readArMembers,
} from './deps/deb-extract.js'
export type {
  Fmp4FragmentChildArgs,
  Fmp4FragmentChildDeps,
} from './ffmpeg/fmp4-fragment-child.js'
export { Fmp4FragmentChild } from './ffmpeg/fmp4-fragment-child.js'
export type {
  Fmp4CloseReason,
  Fmp4Packet,
  Fmp4PrebufferOptions,
  Fmp4PrebufferStats,
  Fmp4SubscribeInput,
  Fmp4SubscriberInfo,
  Fmp4Subscription,
} from './ffmpeg/fmp4-fragment-plane.js'
// The live fMP4 fragment transport. Off the root entry for the same reason:
// the child spawns, and the plane reaches for `node:crypto`. Two consumers in
// two different runners — the broker's `acquireFragments` and the HKSV
// recording delegate in `addon-export-hap` (D84).
export { Fmp4FragmentPlane } from './ffmpeg/fmp4-fragment-plane.js'
export type {
  FfmpegExit,
  FfmpegExitClass,
  FfmpegProcessOptions,
  FfmpegSpawnFn,
  SpawnedFfmpegProcess,
} from './ffmpeg/process.js'
// The ONE ffmpeg spawn/lifecycle wrapper. Node-only (`node:child_process`), so
// it stays off the root entry alongside the filesystem storage provider (D15).
export { defaultFfmpegSpawn, FfmpegProcess } from './ffmpeg/process.js'
// A one-shot site's spawn: the spec seam, else the node's PINNED binary, else
// null and the site refuses by name — never a PATH `ffmpeg` (D540).
export type {
  FfmpegArgvSpawn,
  PinnedFfmpegSpawnAnswer,
} from './ffmpeg/pinned-spawn.js'
export {
  NO_PINNED_FFMPEG_DETAIL,
  pinnedFfmpegSpawner,
  resolvePinnedFfmpegSpawner,
} from './ffmpeg/pinned-spawn.js'
export type {
  ChildCostClaimHandle,
  ChildCostClaimInput,
  ProcStatReader,
} from './process/child-cost-registry.js'
// The spawn-site half of `load-contribution`: an addon claims the children it
// started and reports their cost itself. Node-only (`node:fs` — it reads
// `/proc/<pid>` on demand), so it stays off the root entry.
export {
  ChildCostRegistry,
  NO_COST_CLAIM,
  nodeProcStatReader,
  parseProcCpuSeconds,
  parseProcRssBytes,
  readProcessCost,
} from './process/child-cost-registry.js'
export { FilesystemStorageProvider } from './storage/filesystem-storage-provider.js'
// Temp-then-rename file replacement (D654) — a reader never sees a torn file.
export { writeFileAtomic } from './storage/atomic-write.js'
// The ONE physical-root derivation (D389): `realpath` plus the containment
// test, shared by the recorder's eviction domain and the orchestrator's
// same-root refusal so the two can never disagree about what "the same disk"
// means.
export type { PhysicalRoot, RealpathSync } from './storage/physical-root.js'
export { containsOrEquals, physicalRootOf } from './storage/physical-root.js'
export { canonicalHash } from './utils/canonical-hash.js'
// The stored name of a device-customization block (D663). Node-only
// (`node:crypto` hashes a ref too long for the name), so off the root entry.
export { customizationBlockName } from './composition/customization-name.js'
export type { VerifyExpiringUrlInput } from './utils/expiring-url-signature.js'
// The ONE signed-expiring-URL derivation. Node-only (`node:crypto`), and here
// rather than in an addon because three planes mint these links and addons never
// import each other — see the module docblock.
export {
  signExpiringUrl,
  verifyExpiringUrl,
} from './utils/expiring-url-signature.js'
export { implementedMethodsOf } from './device/implemented-methods.js'
export type {
  DeviceExportShape,
  ExportDelta,
  ExportTargetEntry,
} from './utils/export-reconciler.js'
export {
  canonicalDeviceFingerprint,
  diffExportTargets,
  resolveExportFingerprint,
} from './utils/export-reconciler.js'

// Wake-on-LAN sender: a UDP socket, so node-only (the packet builder is in the root barrel).
export type {
  WakeOnLanDeps,
  WakeOnLanInterface,
  WakeOnLanInterfaces,
  WakeOnLanRefusal,
  WakeOnLanRequest,
  WakeOnLanResult,
  WakeOnLanSocket,
  WakeOnLanTargetFailure,
} from './network/wake-on-lan-node.js'
export { WOL_REFUSAL_REASONS, sendWakeOnLan } from './network/wake-on-lan-node.js'
// The egress sharing key, hashed with `node:crypto` (the plan itself is on the root entry).
export { egressTranscodeSharingKey } from './ffmpeg/egress-sharing-key.js'
// The node-local models directory (`<nodeDataDir>/models`), created on demand.
export { resolveModelsDir } from './util/models-dir.js'
// Whether there is room for a model: the one rule every writer of the models folder asks (D1322).
export type {
  DiskSpace,
  ModelRoom,
  ModelRoomDeps,
  ModelRooms,
  ModelRoomsContext,
  ModelRoomsDeps,
  ModelsLocationRow,
  ModelUse,
} from './util/model-room.js'
export {
  createModelRoom,
  createModelRooms,
  DEFAULT_MODELS_KEEP_FREE_BYTES,
  DEFAULT_MODELS_KEEP_FREE_GB,
  hasRoomFor,
  isKeepFreeBytes,
  isModelFolderFullError,
  keepFreeBytesOfRow,
  leftFreeFor,
  MODEL_IN_USE_FLOOR_BYTES,
  ModelFolderFullError,
  modelRoomsFor,
  readModelsDisk,
  roomBeforeWrite,
  roomNeeding,
} from './util/model-room.js'
// The accelerator facts merge and parse (D1137): read by the kernel's facts-file
// seam inside the runner closure, so they stay off the schema barrel (D28).
export {
  mergeAcceleratorFacts,
  parseAcceleratorFactsJson,
} from './pipeline/auto-tune/accelerator-compute.js'
// The compat boundary from legacy hardware slots to compute units, and the
// questions over units (D1137): read inside the runner closure too, so off the
// schema barrel (D28).
export {
  findUnit,
  hasUnit,
  hostFactsOfSlots,
  nvidiaUsable,
  unitsOfSlots,
} from './inference/available-devices.js'
export type { HardwareSlots } from './inference/available-devices.js'

// What gives way to the cameras: the load of a node's detection against its own normal (D1282, D1293).
export type {
  CameraLoad,
  DetectionLoadWatchDeps,
  LoadJudgement,
  LoadReading,
} from './pipeline/detection-load.js'
export {
  cameraLoadsOf,
  DETECTION_BLIND_MS,
  DETECTION_IN_A_ROW,
  DETECTION_QUIET_MS,
  DETECTION_READ_EVERY_MS,
  DETECTION_ROW_GAP_MS,
  DetectionLoadWatch,
} from './pipeline/detection-load.js'

// The builds of a native app inside an addon's package, as its `app-source` entry.
export type { AppBuildManifest } from './app-builds/app-builds.js'
export {
  APP_BETA_DIR,
  APP_BUILD_MANIFEST,
  APP_BUNDLE_FILES,
  AppBuildManifestSchema,
  readAppEntry,
} from './app-builds/app-builds.js'
export { nodeAppBuildVerifier } from './app-builds/app-build-verifier-node.js'
