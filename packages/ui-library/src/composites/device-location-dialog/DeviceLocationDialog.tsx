/**
 * Where a device is, read-only: its last fix on the cluster map, how old the fix is, and the
 * places it is inside. A device with no fix (`latitude` null) shows the empty text and no marker;
 * an unknown position is never drawn at 0,0 (D393). The membership read is admin-only on the
 * server, so for a viewer it simply names no place.
 */
import { LocationStatusSchema } from '@dominevo/types'
import { MapPin } from 'lucide-react'
import { lazy, Suspense, useMemo, type JSX } from 'react'
import { useUiText } from '../../contexts/ui-text'
import {
  useLocationGetStatus,
  usePlacesGetMapSettings,
  usePlacesGetMembership,
  usePlacesList,
} from '../../generated/system-hooks'
import { formatLastSeen } from '../../lib/format-last-seen'
import { Skeleton } from '../../primitives'
import { ItemFormDialog } from '../item-form-dialog'
import type { GeoMarker, GeoPointValue } from '../geo-point-picker'

// Leaflet stays off the first-paint chunk, like the library's lazy `GeoPointPicker`.
const GeoMap = lazy(() =>
  import('../geo-point-picker/GeoPointPicker').then((m) => ({
    default: m.GeoPointPicker,
  })),
)

export interface DeviceLocationDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly deviceId: number
  /** Names the device in the title; absent, the title is just "Location". */
  readonly deviceName?: string
}

export function DeviceLocationDialog({
  open,
  onClose,
  deviceId,
  deviceName,
}: DeviceLocationDialogProps): JSX.Element | null {
  const t = useUiText()
  const status = useLocationGetStatus({ deviceId }, { enabled: open })
  const places = usePlacesList({}, { enabled: open })
  const membership = usePlacesGetMembership({ deviceId: String(deviceId) }, { enabled: open })
  const settings = usePlacesGetMapSettings({}, { enabled: open })

  // The pushed status reaches the hook untyped; the cap's own schema narrows it.
  const parsed = LocationStatusSchema.safeParse(status.data)
  const fix = parsed.success ? parsed.data : undefined
  const hasFix = fix !== undefined && fix.latitude !== null && fix.longitude !== null
  const value = useMemo((): GeoPointValue | null => {
    if (fix === undefined || fix.latitude === null || fix.longitude === null) return null
    return { latitude: fix.latitude, longitude: fix.longitude, radiusM: null }
  }, [fix])

  // "In no place" is a claim of absence: only an ANSWERED membership (and place list) may make it.
  // A pending, failed or admin-refused read says nothing (D315).
  const placesAnswered = membership.data !== undefined && places.data !== undefined
  const inside = useMemo(() => {
    const ids = new Set(membership.data?.placeIds ?? [])
    return (places.data ?? []).filter((p) => ids.has(p.id))
  }, [membership.data, places.data])
  const markers = useMemo(
    (): readonly GeoMarker[] =>
      inside.map((p) => ({
        id: p.id,
        latitude: p.latitude,
        longitude: p.longitude,
        accuracyM: p.radiusM,
        label: p.name,
      })),
    [inside],
  )

  const age = formatLastSeen(fix?.fixAt, t)

  if (!open) return null
  return (
    <ItemFormDialog
      open
      onClose={onClose}
      icon={MapPin}
      testId="device-location-dialog"
      title={t('uiLibrary.deviceLocation.title', 'Location of {{name}}', {
        name: deviceName,
      })}
    >
      {status.isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : !hasFix ? (
        <p className="text-sm text-foreground-muted">
          {t('uiLibrary.deviceLocation.noPosition', 'No position yet')}
        </p>
      ) : (
        <>
          <p className="text-sm text-foreground">
            {age === null
              ? t('uiLibrary.deviceLocation.fixUnknown', 'Fix time unknown')
              : t('uiLibrary.deviceLocation.fixAge', 'Last fix {{age}}', {
                  age,
                })}
          </p>
          {placesAnswered ? (
            <p className="text-sm text-foreground-muted">
              {inside.length === 0
                ? t('uiLibrary.deviceLocation.noPlace', 'In no place')
                : t('uiLibrary.deviceLocation.inPlaces', 'In')}{' '}
              {inside.map((p, i) => (
                <span key={p.id} className="font-medium text-foreground">
                  {i > 0 ? ', ' : ''}
                  {p.name}
                </span>
              ))}
            </p>
          ) : null}
          <div className="h-72 overflow-hidden rounded-md border border-border">
            {settings.data === undefined ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <Suspense fallback={<Skeleton className="h-full w-full" />}>
                <GeoMap
                  value={value}
                  readOnly
                  markers={markers}
                  tileUrl={settings.data.tileUrl}
                  attribution={settings.data.attribution}
                  geocoderUrl={null}
                />
              </Suspense>
            )}
          </div>
        </>
      )}
    </ItemFormDialog>
  )
}
