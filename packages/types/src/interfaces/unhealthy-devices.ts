/**
 * `pipelineOrchestrator.getUnhealthyDevices`: every enabled device that is unhealthy, each with a
 * typed reason, built from the health digest's camera findings and from the four reasons the
 * digest cannot hold (it reads only in-memory state): the device is offline, detection
 * provisioning failed, detection is not assigned, continuous recording is not recording.
 *
 * A function an operator switched off is never listed (D62). A camera whose status could not be
 * fully read is listed under `unknown`, never as healthy (D315). A source that could not be read is
 * `null` with its reason in `unavailable` (D393). The list is cut at
 * {@link UNHEALTHY_DEVICES_LIMIT} and `truncated` says how many were left out.
 */
import { z } from 'zod'
import { HEALTH_FINDING_KINDS, HealthSeveritySchema } from '../pipeline/health-digest/schemas.js'

export const UNHEALTHY_DEVICES_LIMIT = 50

export const UNHEALTHY_STATUS_CODES = [
  'offline',
  'detection-provisioning-failed',
  'detection-not-assigned',
  'recording-inactive',
] as const

export const UnhealthyReasonSchema = z.object({
  /** One of the status reasons, or a health digest finding kind. */
  code: z.enum([...UNHEALTHY_STATUS_CODES, ...HEALTH_FINDING_KINDS]),
  detail: z.string(),
  /** Set on a digest finding; absent on a status reason. */
  severity: HealthSeveritySchema.optional(),
})
export type UnhealthyReason = z.infer<typeof UnhealthyReasonSchema>

export const UnhealthyDeviceSchema = z.object({
  deviceId: z.number(),
  name: z.string(),
  reasons: z.array(UnhealthyReasonSchema),
})
export type UnhealthyDevice = z.infer<typeof UnhealthyDeviceSchema>

export const UnhealthyDevicesResultSchema = z.object({
  /** Enabled devices examined; `null` when the device list could not be read. */
  checked: z.number().int().nonnegative().nullable(),
  /** `null` when the device list could not be read: unknown, not "all healthy". */
  unhealthy: z.array(UnhealthyDeviceSchema).nullable(),
  truncated: z.number().int().nonnegative(),
  /** Cameras whose status could not be fully read: unknown, never healthy. Cut at the same limit. */
  unknown: z.array(
    z.object({
      deviceId: z.number(),
      name: z.string(),
      stages: z.array(z.object({ stage: z.string(), reason: z.string() })),
    }),
  ),
  unknownTruncated: z.number().int().nonnegative(),
  /** When the health digest the camera findings come from was built; `null` = no tick has run yet. */
  digestAt: z.number().nullable(),
  unavailable: z.record(z.string(), z.string()),
})
export type UnhealthyDevicesResult = z.infer<typeof UnhealthyDevicesResultSchema>
