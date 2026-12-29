/**
 * The models an engine of a node can run, whether they fit there, and how far their download is.
 *
 * Its own module because three capabilities read it (`ai-engines`, `ai-engine-runtime` and, through
 * `llm-shared`, `llm`): declaring it in one of them would make the others import each other.
 */
import { z } from 'zod'
import { ModelLicenseSchema } from '../types/models.js'
import { AiAbilityWordSchema } from './ai-abilities.js'

/** The engines a node can run. A new one is added here with its files (`ensure-engine-binary`). */
export const AI_ENGINE_IDS = ['llama-cpp'] as const
export const AiEngineIdSchema = z.enum(AI_ENGINE_IDS)
export type AiEngineId = z.infer<typeof AiEngineIdSchema>

/** What computes a build. `apple`: the graphics part of an Apple chip. */
export const AiAcceleratorSchema = z.enum(['apple', 'cpu'])
export type AiAccelerator = z.infer<typeof AiAcceleratorSchema>

export const ManagedModelFileSchema = z.object({
  /** `projector`: the second file of a model that sees pictures. */
  role: z.enum(['model', 'projector']),
  url: z.string(),
  /** The name on the node. Never shared by two models: their projectors are often published under one. */
  filename: z.string(),
  sizeBytes: z.number(),
  sha256: z.string(),
})
export type ManagedModelFile = z.infer<typeof ManagedModelFileSchema>

/** One way to run a model: an engine, on a platform, with its files. */
export const ManagedModelBuildSchema = z.object({
  id: z.string(),
  engine: AiEngineIdSchema,
  /** `darwin/arm64`, `linux/x64`. */
  platform: z.string(),
  accelerator: AiAcceleratorSchema,
  quantization: z.string(),
  files: z.array(ManagedModelFileSchema),
  /** Memory it was measured to need. Absent = nobody measured it, and it is never guessed. */
  minRamBytes: z.number().optional(),
  contextSizeDefault: z.number().int().optional(),
})
export type ManagedModelBuild = z.infer<typeof ManagedModelBuildSchema>

export const ManagedModelSchema = z.object({
  id: z.string(),
  label: z.string(),
  family: z.string(),
  /** Words of `AI_ABILITIES`; a word the reader does not know is ignored. */
  abilities: z.array(AiAbilityWordSchema),
  /** `null` = nobody checked which languages it speaks. */
  languages: z.array(z.string()).nullable(),
  license: ModelLicenseSchema,
  builds: z.array(ManagedModelBuildSchema),
})
export type ManagedModel = z.infer<typeof ManagedModelSchema>

/** What a node says of itself. `null` = it could not be measured, never "none" (D393). */
export const AiNodeFactsSchema = z.object({
  nodeId: z.string(),
  platform: z.string(),
  arch: z.string(),
  totalRamBytes: z.number(),
  /** What a model could get now, counting what a running engine would give back when it is replaced. */
  availableRamBytes: z.number().nullable(),
  freeDiskBytes: z.number().nullable(),
  /** The size of the volume the models are on. */
  totalDiskBytes: z.number().nullable(),
  /** What a download leaves free there: the administrator's limit for the node. Absent = the default. */
  keepFreeBytes: z.number().nonnegative().optional(),
  accelerators: z.array(AiAcceleratorSchema),
  /**
   * The engines it can run. `managed`: the hub's own pinned files exist for this platform.
   * `system`: they do not, and the machine has the engine installed.
   */
  engines: z.array(z.object({ engine: AiEngineIdSchema, source: z.enum(['managed', 'system']) })),
})
export type AiNodeFacts = z.infer<typeof AiNodeFactsSchema>

/** Why a build cannot run on a node. */
export const AiFitReasonSchema = z.enum(['platform', 'accelerator', 'engine', 'memory', 'disk'])
export type AiFitReason = z.infer<typeof AiFitReasonSchema>

/** What fit could not judge because nobody measured it: the memory it needs, or what the node has. */
export const AiFitUnknownSchema = z.enum(['memory-needed', 'memory-available', 'disk-free'])
export type AiFitUnknown = z.infer<typeof AiFitUnknownSchema>

/**
 * Whether a build runs on a node now. An unknown never refuses: it is listed in `unknown`. With no
 * measured memory figure a build is refused for memory only when its files alone are larger than the
 * memory the node has available. Only what is missing is judged: a build whose files are all on the
 * node is never refused for memory or disk.
 */
export const AiBuildFitSchema = z.discriminatedUnion('fits', [
  z.object({ fits: z.literal(true), unknown: z.array(AiFitUnknownSchema) }),
  z.object({
    fits: z.literal(false),
    reason: AiFitReasonSchema,
    /** For the disk: what is still to be fetched. */
    needBytes: z.number().optional(),
    /** For the disk: what a download leaves free on the volume, on top of `needBytes`. */
    keepFreeBytes: z.number().optional(),
    haveBytes: z.number().optional(),
  }),
])
export type AiBuildFit = z.infer<typeof AiBuildFitSchema>

/** One measurement of a build on a node. */
export const AiBuildSpeedSchema = z.object({
  ability: AiAbilityWordSchema,
  value: z.number(),
  unit: z.string(),
  at: z.number(),
  engineVersion: z.string(),
})
export type AiBuildSpeed = z.infer<typeof AiBuildSpeedSchema>

/** A build as the catalogue of one node lists it. `speed: null` = not measured there. */
export const AiNodeBuildSchema = ManagedModelBuildSchema.extend({
  fit: AiBuildFitSchema,
  speed: AiBuildSpeedSchema.nullable(),
})
export type AiNodeBuild = z.infer<typeof AiNodeBuildSchema>

export const AiNodeModelEntrySchema = ManagedModelSchema.extend({
  builds: z.array(AiNodeBuildSchema),
  /** The abilities this is THE recommended model for, on this node. At most one model per ability. */
  recommendedFor: z.array(AiAbilityWordSchema),
})
export type AiNodeModelEntry = z.infer<typeof AiNodeModelEntrySchema>

/** The catalogue as it applies to one node. A node that does not answer has no list, never an empty one. */
export const AiModelCatalogSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    facts: AiNodeFactsSchema,
    models: z.array(AiNodeModelEntrySchema),
  }),
  z.object({ status: z.literal('not-reachable'), nodeId: z.string(), error: z.string() }),
  /** The node runs a version from before it could be asked. */
  z.object({ status: z.literal('needs-update'), nodeId: z.string() }),
])
export type AiModelCatalog = z.infer<typeof AiModelCatalogSchema>

/**
 * Where a multi-GB install currently is. A single 0..1 fraction cannot answer
 * "is it stuck?" for an install that is three files (shards + mmproj) followed
 * by a sha256 pass over 22 GB — during which the fraction sat at 1.0 and the
 * node looked hung. Phase + file + bytes is the smallest shape that does.
 */
export const LlmDownloadProgressSchema = z.object({
  phase: z.enum(['downloading', 'verifying']),
  /** The artifact currently moving, e.g. `mmproj-F16.gguf`. */
  file: z.string(),
  fileIndex: z.number().int(),
  fileCount: z.number().int(),
  /** Across the WHOLE install, not the current file. */
  downloadedBytes: z.number(),
  totalBytes: z.number().optional(),
})
export type LlmDownloadProgress = z.infer<typeof LlmDownloadProgressSchema>

/**
 * Why the last download of a model ended without it. `engine`: the engine's own files.
 * `node-outdated`: the node runs a version that cannot be asked for one.
 */
export const AiPreparationFailureSchema = z.enum([
  'network',
  'http',
  'disk-full',
  'checksum',
  'interrupted',
  'engine',
  'node-outdated',
  'error',
])
export type AiPreparationFailure = z.infer<typeof AiPreparationFailureSchema>

/**
 * How ready a model is on a node.
 *
 *   - `missing`   — not on the node, and nothing fetches it.
 *   - `preparing` — its engine or its files are being fetched. `progress` 0..1, `null` = not known yet.
 *   - `failed`    — the last download ended without it. The next use after `retryAfterMs` tries again.
 *   - `refused`   — it does not fit the node, so nothing was fetched.
 */
export const AiModelPreparationSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready') }),
  z.object({ state: z.literal('missing') }),
  z.object({
    state: z.literal('preparing'),
    progress: z.number().min(0).max(1).nullable(),
    download: LlmDownloadProgressSchema.optional(),
  }),
  z.object({
    state: z.literal('failed'),
    reason: AiPreparationFailureSchema,
    message: z.string(),
    /**
     * 0 = the next use tries again at once. `null` = no use does, because the same files would fail
     * again: only a save of the profile or an install asked for by an administrator.
     */
    retryAfterMs: z.number().int().min(0).nullable(),
  }),
  z.object({
    state: z.literal('refused'),
    reason: AiFitReasonSchema,
    message: z.string(),
    needBytes: z.number().optional(),
    keepFreeBytes: z.number().optional(),
    haveBytes: z.number().optional(),
  }),
])
export type AiModelPreparation = z.infer<typeof AiModelPreparationSchema>
