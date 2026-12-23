/**
 * What a node remembers about loading models on its accelerators.
 *
 * The OpenVINO and Core ML load probes (D910, D926) load a model in a throwaway
 * process the first time and save one verdict per (model, device) next to the
 * model. Nothing outside the inference worker used to read those files, so a
 * node whose models all crashed on the GPU still looked healthy to every
 * caller. `pipeline-runner.getAcceleratorVerdicts` serves them; this is its
 * shape. A failed read is a stated reason, never an empty list (D393, D315).
 */
import { z } from 'zod'

/** The probes that save a verdict, by the model format they load. */
export const ProbeFormatSchema = z.enum(['openvino', 'coreml'])
export type ProbeFormat = z.infer<typeof ProbeFormatSchema>

/**
 * A stored verdict. `suspect` is a crash seen once (or twice inside the
 * cool-off): the pool still re-probes it. `crashed` is confirmed: the pool
 * refuses the model on that device. `no-device` and `inconclusive` are never
 * stored, so they never appear here.
 */
export const ProbeVerdictSchema = z.enum(['ok', 'suspect', 'crashed'])
export type ProbeVerdict = z.infer<typeof ProbeVerdictSchema>

/** Why a verdict no longer describes what runs now. */
export const VerdictStaleReasonSchema = z.enum([
  /** The model file differs from the one the verdict was measured on. */
  'model-changed',
  /** The model file the verdict names is no longer on the node. */
  'model-missing',
  /** A newer verdict for the same format was measured under another runtime or driver. */
  'runtime-changed',
])
export type VerdictStaleReason = z.infer<typeof VerdictStaleReasonSchema>

export const AcceleratorVerdictEntrySchema = z.object({
  /** The model file's name without its extension; never a path. */
  model: z.string(),
  /**
   * The catalog model id this file belongs to, from the catalog's own file
   * name for the format (never by stripping a prefix). Null: the file is in no
   * catalog entry any more (a model that was removed or renamed), so no
   * recommendation can be about it.
   */
  modelId: z.string().nullable(),
  format: ProbeFormatSchema,
  /** The device as the verdict file names it (`GPU`, `NPU`, `ane`, ...). */
  device: z.string(),
  /** The inference device key it belongs to (`openvino:gpu`, `coreml:ane`). */
  deviceKey: z.string(),
  verdict: ProbeVerdictSchema,
  crashCount: z.number().int().min(0),
  /** Epoch ms of the last crash; null when none was recorded or the record predates timestamps. */
  lastCrashAtMs: z.number().nullable(),
  /** What the probe said, with paths and addresses removed. */
  detail: z.string(),
  /** The runtime (OpenVINO version and GPU architecture, or the macOS build) it was measured under; null when the file does not say. */
  runtime: z.string().nullable(),
  /** Non-null: the verdict is history, not a statement about what runs now. */
  staleReason: VerdictStaleReasonSchema.nullable(),
})
export type AcceleratorVerdictEntry = z.infer<typeof AcceleratorVerdictEntrySchema>

export const AcceleratorVerdictsResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('read'),
    entries: z.array(AcceleratorVerdictEntrySchema).readonly(),
    /**
     * Files that were there and could not be used, each with the reason. A
     * file whose NAME carries a model and a device says which (`deviceKey`,
     * `model`); a name that carries neither leaves both null.
     */
    skipped: z
      .array(
        z.object({
          file: z.string(),
          reason: z.string(),
          deviceKey: z.string().nullable(),
          model: z.string().nullable(),
        }),
      )
      .readonly(),
    /**
     * What the answer could not cover, in words: files left unread because of
     * a bound, a runtime that could not be compared. Empty when nothing is missing.
     */
    notes: z.array(z.string()).readonly(),
  }),
  /** The verdict folders exist or are absent, and hold no verdict file: nothing was ever probed. */
  z.object({ status: z.literal('none-recorded') }),
  /** The folder could not be read at all. Not "none": the reason says why. */
  z.object({ status: z.literal('unreadable'), reason: z.string() }),
])
export type AcceleratorVerdictsResult = z.infer<typeof AcceleratorVerdictsResultSchema>

/** Two crashes this far apart confirm a crash (mirrors `CRASH_COOL_OFF_SEC` in the probes). */
export const PROBE_CRASH_COOL_OFF_SEC = 600
/** Crashes needed to confirm (mirrors `CRASHES_TO_CONFIRM` in the probes). */
export const PROBE_CRASHES_TO_CONFIRM = 2
