/** The Recordings page's address and its query parameters. */
import { EXPORT_CAMERA_PARAM } from '../recordings/export-camera-filter'

export const ARCHIVE_PATH = '/recordings'
export const LIBRARY_EXPORTS_PATH = '/library?tab=exports'

/** `?section=` of the Archive page: `overview` | `cameras`. */
export const SECTION_PARAM = 'section'
/** `?camera=<deviceId>` of the Cameras section. */
export const CAMERA_PARAM = 'camera'
/** `?view=` of the Cameras section: `review` | `health` | `settings`. */
export const VIEW_PARAM = 'view'

/** A view of the Cameras section. */
export type ArchiveCameraView = 'review' | 'health' | 'settings'

/** The Cameras section, open on one camera (and one of its views). */
export function archiveCameraPath(deviceId: number, view?: ArchiveCameraView): string {
  const base = `${ARCHIVE_PATH}?${SECTION_PARAM}=cameras&${CAMERA_PARAM}=${String(deviceId)}`
  return view === undefined ? base : `${base}&${VIEW_PARAM}=${view}`
}

/** Library → Exports, narrowed to one camera when one is given. */
export function libraryExportsPath(deviceId?: number): string {
  return deviceId === undefined
    ? LIBRARY_EXPORTS_PATH
    : `${LIBRARY_EXPORTS_PATH}&${EXPORT_CAMERA_PARAM}=${String(deviceId)}`
}
