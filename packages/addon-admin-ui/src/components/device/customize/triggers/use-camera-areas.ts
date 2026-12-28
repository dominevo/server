/** The areas drawn on a camera, as a link names them: not answered, unreadable, or known. */
import { useZonesListZones } from '@dominevo/ui-library'
import type { NamedArea } from './link-areas'

export interface CameraArea extends NamedArea {
  /** A closed area. A line to cross holds nobody, so it is not offered. */
  readonly drawn: boolean
}

export type CameraAreas =
  | { readonly kind: 'pending' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'known'; readonly all: readonly CameraArea[] }

export function useCameraAreas(deviceId: number): CameraAreas {
  // Read again when the operator comes back from the page where areas are drawn.
  const query = useZonesListZones({ deviceId }, { refetchOnWindowFocus: 'always' })
  if (query.data !== undefined) {
    return {
      kind: 'known',
      all: query.data.map(({ id, name, kind }) => ({ id, name, drawn: kind === 'polygon' })),
    }
  }
  return { kind: query.status === 'error' ? 'unknown' : 'pending' }
}
