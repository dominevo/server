/**
 * Who may read a camera's recorded media over HTTP (planning#1644, D1274): footage, stills, the
 * camera's own clips, detection pictures, finished exports. Each plane asks the question of the
 * API method that serves the same media, of the same matcher, on every request, with the
 * principal the verifier just returned. A grant that changes counts from the next request.
 *
 * Two shapes, by what the address names:
 * - a camera (`/<deviceId>/...`): judged BEFORE the request is forwarded
 *   ({@link authorizeRecordedPath}); a refusal is a 403 with a coded reason;
 * - a row (`/m/<id>`, `/<exportId>.mp4`): the addon names the row's camera in a response header and
 *   the hub judges BEFORE the first byte is relayed ({@link answerGateFor}); a refusal is the 404 of
 *   an unknown row.
 */
import type { IncomingHttpHeaders } from 'node:http'
import type { AnswerJudge, DeviceScopeLookup } from '@dominevo/server/system'
import {
  type AnswerJudgedGate,
  CAMERA_NOT_ALLOWED_REASON,
  type DataPlaneDeviceGate,
  isAnswerJudgedGate,
  liveMediaDeviceIdOfPath,
  MEDIA_DEVICE_HEADER,
  MEDIA_WITHOUT_CAMERA,
  SHARE_DEVICES_HEADER,
} from '@dominevo/types'
import { mediaAccessOf, type RecordedMediaProbe } from '../api/trpc/device-access.js'
import type { AddonRouteAuthLogger } from './addon-route-auth.js'
import type { Principal } from './credential-verifier.js'

/** The gates of recorded media, as opposed to the live picture and the talk session. */
export type RecordedMediaGate = Exclude<DataPlaneDeviceGate, 'live-media' | 'talk'>

/** The API method each gate stands for. */
const PROBES: Readonly<Record<RecordedMediaGate, RecordedMediaProbe>> = {
  recording: 'recording.getPlayback',
  videoclips: 'videoclips.getClipPlayback',
  'event-media': 'pipelineAnalytics.getEventMedia',
  'recording-export': 'recording.getPlayback',
}

export function isRecordedMediaGate(
  gate: DataPlaneDeviceGate | undefined,
): gate is RecordedMediaGate {
  return gate !== undefined && gate !== 'live-media' && gate !== 'talk'
}

export type RecordedPathVerdict =
  | { readonly ok: true; readonly deviceId: number }
  | {
      readonly ok: false
      readonly status: 403
      readonly deviceId: number | null
      readonly retryAfterSeconds?: undefined
    }

interface JudgeInput {
  readonly principal: Principal
  readonly lookup: DeviceScopeLookup
  readonly logger: AddonRouteAuthLogger
  readonly addonId: string
}

/**
 * The gate of a plane whose address names the camera. A camera that does not exist gets the
 * refusal of one that is not granted; an administrator is not asked whether it still exists, so
 * the footage of a removed camera stays readable to them.
 */
export function authorizeRecordedPath(
  input: JudgeInput & {
    readonly gate: Exclude<RecordedMediaGate, AnswerJudgedGate>
    /** The path after the plane's prefix, no query. */
    readonly rest: string
  },
): RecordedPathVerdict {
  const { principal, logger } = input
  const deviceId = liveMediaDeviceIdOfPath(input.rest)
  if (
    deviceId !== null &&
    mediaAccessOf(principal, { deviceId }, input.lookup, PROBES[input.gate])
  ) {
    return { ok: true, deviceId }
  }
  logger.warn('recorded media: refused', {
    ...(deviceId !== null ? { tags: { deviceId } } : {}),
    meta: {
      addonId: input.addonId,
      gate: input.gate,
      why: deviceId === null ? 'no-camera-in-address' : 'not-allowed',
      credential: principal.auditTag,
      credentialId: principal.credentialId,
    },
  })
  return { ok: false, status: 403, deviceId }
}

/** The body of a refusal on a plane whose address names the camera. */
export const RECORDED_PATH_REFUSAL = {
  status: 403,
  headers: { 'cache-control': 'no-store' },
  body: { error: 'No access to this camera', reason: CAMERA_NOT_ALLOWED_REASON },
} as const

/** The one answer for a row that does not exist and for a row of a camera that is not granted. */
const ROW_NOT_FOUND = {
  status: 404,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify({ error: 'Not found' }),
} as const

/** The camera an answer names; `null` when it names none or something that is not a camera id. */
function namedCamera(headers: IncomingHttpHeaders): number | null {
  const raw = headers[MEDIA_DEVICE_HEADER]
  return typeof raw === 'string' && /^\d{1,10}$/.test(raw) ? Number(raw) : null
}

/** The devices of a share link, or `null` when the caller is not one. */
function linkDevices(
  shareHeaders: Readonly<Record<string, string>> | null,
): ReadonlySet<number> | null {
  const raw = shareHeaders?.[SHARE_DEVICES_HEADER]
  if (raw === undefined) return null
  return new Set(
    raw
      .split(',')
      .filter((id) => id !== '')
      .map(Number),
  )
}

/**
 * The judge of an answer-judged plane, `undefined` for any other plane. An administrator is never
 * refused. For everybody else an answer that carries media and names no camera is refused and
 * logged by name: a handler that forgot the camera must not serve it.
 */
export function answerGateFor(
  input: JudgeInput & {
    readonly deviceGate: DataPlaneDeviceGate | undefined
    readonly shareHeaders: Readonly<Record<string, string>> | null
    /** The path after the plane's prefix, no query: names the row in the log line. */
    readonly rest: string
  },
): AnswerJudge | undefined {
  const { deviceGate: gate, principal, lookup, logger } = input
  if (gate === undefined || !isAnswerJudgedGate(gate)) return undefined
  const link = linkDevices(input.shareHeaders)
  if (principal.isAdmin && link === null) return () => null

  const allowed = (deviceId: number): boolean => {
    if (link !== null) return deviceId !== MEDIA_WITHOUT_CAMERA && link.has(deviceId)
    if (deviceId === MEDIA_WITHOUT_CAMERA) {
      // An uploaded photograph of a known person: the right of the method that lists them.
      return gate === 'event-media' && mediaAccessOf(principal, {}, lookup, PHOTOGRAPH_PROBE)
    }
    return mediaAccessOf(principal, { deviceId }, lookup, PROBES[gate])
  }

  return (status, headers) => {
    const deviceId = namedCamera(headers)
    if (deviceId !== null && allowed(deviceId)) return null
    if (deviceId === null) {
      if (status === 403 || status === 404) return ROW_NOT_FOUND
      // Not media: a wrong method, a handler that failed. Nothing of a row is in it.
      if (status >= 400 && status !== 416) return null
    }
    logger.warn(
      deviceId === null
        ? 'recorded media: refused, the answer names no camera'
        : 'recorded media: refused',
      {
        ...(deviceId !== null && deviceId !== MEDIA_WITHOUT_CAMERA ? { tags: { deviceId } } : {}),
        meta: {
          addonId: input.addonId,
          gate,
          row: input.rest,
          why: deviceId === null ? 'no-camera-named' : 'not-allowed',
          credential: principal.auditTag,
          credentialId: principal.credentialId,
        },
      },
    )
    return ROW_NOT_FOUND
  }
}

/** The API method that lists the pictures a known person was enrolled with. */
const PHOTOGRAPH_PROBE: RecordedMediaProbe = 'faceGallery.listIdentitySamples'
