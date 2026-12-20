/**
 * Add / edit one place: a name and a circle on the map. The draft lives here and is written once,
 * on Save (`places.upsert`); closing the dialog discards it. The address of the picked point is
 * shown under the map. "Use current position" (the browser's own position) is offered only while
 * adding a place: a saved place already has its position.
 */
import type { Place } from '@dominevo/types'
import {
  Button,
  FormField,
  GeoAddress,
  GeoPointPicker,
  Input,
  ItemFormDialog,
  Skeleton,
  useGeocoderGetStatus,
  useMapProviderGetMapConfig,
  usePlacesUpsert,
  type GeoMarker,
  type GeoPointValue,
} from '@dominevo/ui-library'
import { MapPin } from 'lucide-react'
import { Suspense, useMemo, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { hubPath } from '../../lib/mount'
import { formatCoordinates, inputOfPlaceDraft, type PlaceDraft } from './places-model'

export interface PlaceDialogProps {
  readonly draft: PlaceDraft
  /** The other places, drawn on the map as context. */
  readonly others: readonly Place[]
  readonly onClose: () => void
  readonly onSaved: () => void
}

export function PlaceDialog({
  draft: initial,
  others,
  onClose,
  onSaved,
}: PlaceDialogProps): ReactElement {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<PlaceDraft>(initial)
  const mapConfig = useMapProviderGetMapConfig({})
  const geocoder = useGeocoderGetStatus({})
  const upsert = usePlacesUpsert({ onSuccess: onSaved })

  const value: GeoPointValue | null =
    draft.latitude === null || draft.longitude === null
      ? null
      : { latitude: draft.latitude, longitude: draft.longitude, radiusM: draft.radiusM }
  const markers = useMemo(
    (): readonly GeoMarker[] =>
      others
        .filter((p) => p.id !== draft.id)
        .map((p) => ({
          id: p.id,
          latitude: p.latitude,
          longitude: p.longitude,
          accuracyM: p.radiusM,
          label: p.name,
        })),
    [others, draft.id],
  )
  const input = inputOfPlaceDraft(draft)

  const pick = (next: GeoPointValue): void =>
    setDraft((d) => ({
      ...d,
      latitude: next.latitude,
      longitude: next.longitude,
      radiusM: next.radiusM ?? d.radiusM,
    }))

  return (
    <ItemFormDialog
      open
      onClose={onClose}
      icon={MapPin}
      testId="place-dialog"
      title={
        draft.id === undefined
          ? t('system.places.addTitle', 'Add place')
          : t('system.places.editTitle', 'Edit place')
      }
      error={upsert.error?.message ?? null}
      footer={
        <Button
          disabled={input === null || upsert.isPending}
          onClick={() => {
            if (input !== null) upsert.mutate(input)
          }}
        >
          {t('common.save', 'Save')}
        </Button>
      }
    >
      <FormField label={t('system.places.name', 'Name')} required>
        <Input
          aria-label={t('system.places.name', 'Name')}
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
        />
      </FormField>
      <FormField
        label={t('system.places.area', 'Area')}
        description={
          value === null
            ? t(
                'system.places.areaHint',
                'Click the map to place it, then drag the ring to size it.',
              )
            : t('system.places.areaValue', '{{coordinates}} · radius {{radius}} m', {
                coordinates: formatCoordinates(value.latitude, value.longitude),
                radius: draft.radiusM,
              })
        }
      >
        <div>
          {mapConfig.data === undefined ? (
            <Skeleton className="h-72 w-full" />
          ) : (
            <Suspense fallback={<Skeleton className="h-72 w-full" />}>
              <GeoPointPicker
                value={value}
                onChange={pick}
                markers={markers}
                tileUrl={hubPath(mapConfig.data.tileUrlTemplate)}
                attribution={mapConfig.data.attribution}
                geocoderHost={geocoder.data?.host ?? null}
                locate={draft.id === undefined}
              />
            </Suspense>
          )}
          <div className="mt-2">
            <GeoAddress
              latitude={draft.latitude}
              longitude={draft.longitude}
            />
          </div>
        </div>
      </FormField>
    </ItemFormDialog>
  )
}
