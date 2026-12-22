/**
 * `deviceManager.getDeviceReport`: one device — online state, provider addon and node, bound
 * capabilities, runtime-state freshness and, for a camera, its pipeline, recording state, the
 * functions an operator switched off, and its latest object events.
 *
 * Two rules decide every verdict (D62, D315): a function an operator switched off is named as
 * switched off, never as a fault; a stage the status call could not read supports no conclusion
 * and is `unknownStages`, never healthy or absent. A part the hub could not read is `null` with its
 * reason in `unavailable`. Per device only, through the device's own bindings.
 */
import { z } from 'zod'

export const DEVICE_REPORT_BINDING_LIMIT = 40
export const DEVICE_REPORT_EVENT_LIMIT = 5

export const DeviceReportInputSchema = z.object({ deviceId: z.number().int() })
export type DeviceReportInput = z.infer<typeof DeviceReportInputSchema>

export const WhyOffSchema = z.object({
  /** `device`, or the switch id (`object-detection`, `recording`, ...). */
  function: z.string(),
  reason: z.string(),
})
export type WhyOff = z.infer<typeof WhyOffSchema>

export const UnknownStageSchema = z.object({ stage: z.string(), reason: z.string() })
export type UnknownStage = z.infer<typeof UnknownStageSchema>

export const DeviceReportPipelineSchema = z.object({
  detectionNodeId: z.string().nullable(),
  decoderNodeId: z.string().nullable(),
  sourceNodeId: z.string().nullable(),
  detection: z
    .object({ phase: z.string(), actualFps: z.number(), provisioning: z.string() })
    .nullable(),
  brokerProfiles: z.array(z.object({ profile: z.string(), status: z.string() })).nullable(),
})
export type DeviceReportPipeline = z.infer<typeof DeviceReportPipelineSchema>

export const DeviceReportResultSchema = z.object({
  deviceId: z.number(),
  /** `false` only when the hub ANSWERED "no such device"; an unanswered read is `null`. */
  found: z.boolean().nullable(),
  device: z
    .object({
      name: z.string(),
      type: z.string().nullable(),
      addonId: z.string().nullable(),
      location: z.string().nullable(),
      online: z.boolean().nullable(),
      disabled: z.boolean(),
    })
    .nullable(),
  /** The nodes the device's providers run on; `null` when the bindings could not be read. */
  nodes: z.array(z.string()).nullable(),
  bindings: z
    .object({
      count: z.number().int().nonnegative(),
      caps: z.array(z.string()),
      truncated: z.number().int().nonnegative(),
    })
    .nullable(),
  runtimeState: z
    .object({
      /** Age of the newest `lastFetchedAt` any capability reports; `null` = none reports one. */
      newestFetchAgeMs: z.number().nullable(),
      oldestFetchAgeMs: z.number().nullable(),
      statusChangedAgeMs: z.number().nullable(),
    })
    .nullable(),
  /** Cameras only. `null` = not a camera, or the camera status could not be read. */
  pipeline: DeviceReportPipelineSchema.nullable(),
  recording: z.object({ mode: z.string(), active: z.boolean() }).nullable(),
  /** The functions an operator switched off. `null` = the switch set could not be read: unknown, not "nothing off". */
  switchedOff: z.array(z.string()).nullable(),
  whyOff: z.array(WhyOffSchema),
  unknownStages: z.array(UnknownStageSchema),
  recentEvents: z
    .array(
      z.object({
        id: z.number(),
        timestamp: z.number(),
        className: z.string().nullable(),
        trackId: z.string().nullable(),
      }),
    )
    .nullable(),
  unavailable: z.record(z.string(), z.string()),
})
export type DeviceReportResult = z.infer<typeof DeviceReportResultSchema>
