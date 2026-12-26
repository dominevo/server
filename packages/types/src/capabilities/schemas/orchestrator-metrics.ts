/** Shared Zod schemas for the runtime pipeline orchestrator metrics. */

import { z } from 'zod'

export const OrchestratorMetricsSchema = z.object({
  activeCameras: z.number(),
  throttledCameras: z.number(),
  avgInferenceTimeMs: z.number(),
  queueDepth: z.number(),
})

export const CameraMetricsSchema = z.object({
  detectionMode: z.enum(['disabled', 'always-on', 'on-motion']),
  configuredFps: z.number(),
  actualFps: z.number(),
  queueDepth: z.number(),
  avgInferenceTimeMs: z.number(),
  droppedFrames: z.number(),
  /**
   * Native crops this runner could not produce for the camera (the caller was
   * handed nothing), cumulative since attach. Additive: a runner that predates
   * it omits the field, which a reader treats as unknown, never zero.
   */
  nativeCropMisses: z.number().optional(),
  /**
   * What the inference engine did with this camera's frames, cumulative since attach: two readings give
   * the exact rate and mean time between them, which `avgInferenceTimeMs` (its last hundred frames,
   * sheds included) cannot. `unanswered`: it was asked, and timed out or failed. `shed`: refused because
   * it was full. `superseded`: a newer frame took its place before it was asked; motion frames are not in
   * it, though `droppedFrames` counts them. Absent on a runner that predates it: unknown, never zero.
   */
  inference: z
    .object({
      answered: z.number(),
      answeredMs: z.number(),
      unanswered: z.number(),
      shed: z.number(),
      superseded: z.number(),
    })
    .optional(),
  phase: z.enum(['idle', 'watching', 'active']),
})

export const CameraMetricsWithDeviceIdSchema = CameraMetricsSchema.extend({
  deviceId: z.number(),
})
