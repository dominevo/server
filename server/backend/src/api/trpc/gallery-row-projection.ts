/**
 * The answers of the gallery, export and live-session lists, cut to the cameras the caller may view
 * (planning#1644). These methods are not about one device, so the matcher cannot decide them from
 * the input: a person holding "faces" sees the faces of their cameras. The question per row is the
 * one the plane that serves the row's picture asks, so a list never names a picture it cannot show.
 *
 * A row that names no camera is dropped, except a photograph an operator uploaded. A cover whose
 * camera is not viewable is taken off its row: the person or vehicle stays, without the picture.
 */
import { DEVICE_VIEW_PROBE, type RecordedMediaProbe } from './device-access.js'

/** The question a list asks per camera: may the caller read its media, or the device at all. */
export type CameraCutProbe = RecordedMediaProbe | typeof DEVICE_VIEW_PROBE

type MayRead = (probe: CameraCutProbe, deviceId: number) => boolean

type Cut =
  | { readonly kind: 'rows'; readonly probe: CameraCutProbe; readonly key?: string }
  | { readonly kind: 'covers' }

const PICTURE: RecordedMediaProbe = 'pipelineAnalytics.getEventMedia'

const CUTS: ReadonlyMap<string, Cut> = new Map<string, Cut>([
  ['faceGallery.listRecentFaces', { kind: 'rows', probe: PICTURE }],
  ['faceGallery.listIdentitySamples', { kind: 'rows', probe: PICTURE }],
  ['faceGallery.auditIdentitySamples', { kind: 'rows', probe: PICTURE, key: 'rows' }],
  ['faceGallery.listIdentities', { kind: 'covers' }],
  ['plateGallery.listPlates', { kind: 'rows', probe: PICTURE }],
  ['plateGallery.searchPlates', { kind: 'rows', probe: PICTURE }],
  ['plateGallery.listVehicleSamples', { kind: 'rows', probe: PICTURE }],
  ['plateGallery.listVehicles', { kind: 'covers' }],
  ['recordingExport.listExports', { kind: 'rows', probe: 'recording.getPlayback' }],
  ['streamBroker.getLiveViewerCounts', { kind: 'rows', probe: DEVICE_VIEW_PROBE }],
  ['streamBroker.listRecentWebrtcConnectFailures', { kind: 'rows', probe: DEVICE_VIEW_PROBE }],
])

export const CAMERA_CUT_METHODS: ReadonlySet<string> = new Set(CUTS.keys())

function isRow(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** One verdict per camera and answer: a page of 500 rows names a handful of cameras. */
function remembered(mayRead: MayRead): MayRead {
  const known = new Map<string, boolean>()
  return (probe, deviceId) => {
    const key = `${probe}:${String(deviceId)}`
    const verdict = known.get(key) ?? mayRead(probe, deviceId)
    known.set(key, verdict)
    return verdict
  }
}

const isPhotograph = (row: Readonly<Record<string, unknown>>): boolean =>
  row['deviceId'] === undefined && row['source'] === 'photo'

function withoutCover(row: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith('cover')))
}

/** `data` as the caller of `path` may see it; unchanged for a method that is not in the table. */
export function cutToViewableCameras(path: string, data: unknown, ask: MayRead): unknown {
  const cut = CUTS.get(path)
  if (cut === undefined) return data
  const mayRead = remembered(ask)
  if (cut.kind === 'covers') {
    if (!Array.isArray(data)) return []
    return data.filter(isRow).map((row) => {
      const camera = row['coverDeviceId']
      return typeof camera === 'number' && mayRead(PICTURE, camera) ? row : withoutCover(row)
    })
  }
  const keep = (row: unknown): boolean => {
    if (!isRow(row)) return false
    const camera = row['deviceId']
    return typeof camera === 'number' ? mayRead(cut.probe, camera) : isPhotograph(row)
  }
  const rowsOf = (value: unknown): readonly unknown[] =>
    Array.isArray(value) ? value.filter(keep) : []
  if (cut.key === undefined) return rowsOf(data)
  return isRow(data) ? { ...data, [cut.key]: rowsOf(data[cut.key]) } : data
}
