/**
 * Where a device is, read-only: its last fix on the cluster map, the address of that fix, how old
 * it is, and the places it is inside. The position is the DEVICE's own (its `location` status, what
 * a phone reports through the app); the dialog never asks the browser where it is. A device with
 * no fix (`latitude` null) shows the empty text, no marker and no address; an unknown position is
 * never drawn at 0,0 (D393). The membership read is admin-only on the server, so for a viewer it
 * simply names no place. The title names the owning account beside the device, when it is known.
 */
import { LocationStatusSchema } from '@dominevo/types'
import { MapPin } from 'lucide-react'
import { lazy, Suspense, useMemo, useState, type JSX } from 'react'
import { useUiText } from '../../contexts/ui-text'
import {
  useDeviceManagerGetDevice,
  useLocationGetStatus,
  useMapProviderGetMapConfig,
  usePersonalDeviceAppListStays,
  usePlacesGetMembership,
  usePlacesList,
} from '../../generated/system-hooks'
import { formatLastSeen } from '../../lib/format-last-seen'
import { pageLocale } from '../../lib/format-locale'
import { hubPath } from '../../lib/hub-mount'
import { Skeleton } from '../../primitives'
import { useDeviceLabelById } from '../device-name'
import { useDeviceOwnerName } from '../device-owner'
import { GeoAddress } from '../geo-point-picker/GeoAddress'
import { ItemFormDialog } from '../item-form-dialog'
import type { GeoMarker, GeoPointValue } from '../geo-point-picker'
import { DeviceStaysTable } from './DeviceStaysTable'

/** The stays list reads the last day. */
const STAYS_WINDOW_MS = 24 * 60 * 60 * 1000
/** Marker ids of the stays, apart from the ids of the places. */
const STAY_MARKER_PREFIX = 'stay:'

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
  /** Names the device in the title; absent, the dialog names the device it read itself. */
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
  const mapConfig = useMapProviderGetMapConfig({}, { enabled: open })
  const device = useDeviceManagerGetDevice({ deviceId }, { enabled: open })
  const ownerName = useDeviceOwnerName(open ? device.data?.ownerUserId : null)
  // The hero button passes no name: the title then names the device this dialog read. A bare
  // `#id` means the device is not known yet, and is not a name worth a title.
  const readLabel = useDeviceLabelById(deviceId, 'full', device.data?.name)
  const passedName = deviceName?.trim() ?? ''
  const titleName =
    passedName !== '' ? passedName : readLabel === `#${String(deviceId)}` ? '' : readLabel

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

  // The stays of a personal device (a phone's trail); other devices have none, so nothing is asked.
  const isPersonal = device.data?.type === 'personal-device'
  // The window ends when the dialog OPENS: a dialog kept mounted while closed would otherwise show
  // the 24 h that ended when it was mounted, and a wrong "Now".
  const [windowEnd, setWindowEnd] = useState(() => Date.now())
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setWindowEnd(Date.now())
  }
  const stays = usePersonalDeviceAppListStays(
    {
      deviceId,
      sinceMs: windowEnd - STAYS_WINDOW_MS,
      untilMs: windowEnd,
      locale: pageLocale(),
    },
    { enabled: open && isPersonal },
  )
  const [selectedStartMs, setSelectedStartMs] = useState<number | null>(null)
  const selectedMarkerId =
    selectedStartMs === null ? null : `${STAY_MARKER_PREFIX}${String(selectedStartMs)}`
  // The pin of the current position is always drawn (the picker's value); a selected stay adds one.
  const allMarkers = useMemo((): readonly GeoMarker[] => {
    const selected = (stays.data?.stays ?? []).find((s) => s.startMs === selectedStartMs)
    if (selected === undefined) return markers
    return [
      ...markers,
      {
        id: `${STAY_MARKER_PREFIX}${String(selected.startMs)}`,
        latitude: selected.lat,
        longitude: selected.lon,
        accuracyM: null,
        label:
          selected.address?.displayName ??
          `${t('uiLibrary.deviceStays.unknownLocation', 'Unknown location')} (${selected.lat.toFixed(5)}, ${selected.lon.toFixed(5)})`,
        selected: true,
      },
    ]
  }, [markers, stays.data, selectedStartMs, t])

  const age = formatLastSeen(fix?.fixAt, t)

  const staysTitle = t('uiLibrary.deviceStays.title', 'Last 24 hours')
  if (!open) return null
  return (
    <ItemFormDialog
      open
      onClose={onClose}
      icon={MapPin}
      width={isPersonal ? 'xl' : undefined}
      testId="device-location-dialog"
      title={
        titleName === ''
          ? t('uiLibrary.deviceLocation.button', 'Location')
          : ownerName === null
            ? t('uiLibrary.deviceLocation.title', 'Location of {{name}}', {
                name: titleName,
              })
            : t('uiLibrary.deviceLocation.titleOwned', 'Location of {{name}} ({{owner}})', {
                name: titleName,
                owner: ownerName,
              })
      }
    >
      {status.isPending ? (
        <Skeleton className="h-72 w-full" />
      ) : !hasFix ? (
        <p className="text-sm text-foreground-muted">
          {t('uiLibrary.deviceLocation.noPosition', 'No position yet')}
        </p>
      ) : (
        <>
          <GeoAddress
            deviceId={deviceId}
            latitude={fix?.latitude ?? null}
            longitude={fix?.longitude ?? null}
          />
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
          <div>
            {mapConfig.data === undefined ? (
              <Skeleton className="h-72 w-full" />
            ) : (
              <Suspense fallback={<Skeleton className="h-72 w-full" />}>
                <GeoMap
                  value={value}
                  readOnly
                  markers={allMarkers}
                  focusMarkerId={selectedMarkerId}
                  tileUrl={hubPath(mapConfig.data.tileUrlTemplate)}
                  attribution={mapConfig.data.attribution}
                />
              </Suspense>
            )}
          </div>
          {isPersonal ? (
            <section className="flex flex-col gap-2" aria-label={staysTitle}>
              <h3 className="text-sm font-medium text-foreground">{staysTitle}</h3>
              {stays.isPending ? (
                <Skeleton className="h-24 w-full" />
              ) : stays.isError ? (
                <p role="alert" className="text-sm text-danger">
                  {t('uiLibrary.deviceStays.failed', 'The stays could not be loaded.')}
                </p>
              ) : (
                <DeviceStaysTable
                  stays={stays.data?.stays ?? []}
                  truncated={stays.data?.truncated ?? false}
                  selectedStartMs={selectedStartMs}
                  onSelect={(s) => setSelectedStartMs(s.startMs)}
                  now={windowEnd}
                />
              )}
            </section>
          ) : null}
        </>
      )}
    </ItemFormDialog>
  )
}
