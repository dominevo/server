/**
 * Site location — the installation's coordinates, on the hub-wide Settings page.
 *
 * This is deliberately NOT a declarative `ConfigUISchema` section like
 * everything else on this page. Two numbers would fit one, but the thing that
 * makes the setting honest does not: the operator has to be able to see whether
 * the value in the box is theirs or a guess the hub made from its public IP. A
 * `number` field cannot say that, and an operator who cannot tell the two apart
 * will eventually trust the guess.
 *
 * So: a provenance badge, a Detect button (the ONLY retry path — nothing
 * re-derives on a timer), and a Clear that leaves the derivation spent rather
 * than re-arming it.
 *
 * The coordinates are a draft saved with the rest of the page (`page-save`):
 * typing writes nothing. Detect and Clear are one-shot actions and act at once.
 */

import {
  Badge,
  Button,
  Card,
  FormSaveBar,
  Input,
  useSystemDetectSiteLocation,
  useSystemGetSiteLocation,
  useSystemSetSiteLocation,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { MapPin, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageSaveRequest, usePageSaveSection } from './page-save'

/** tRPC cache key for the `system` router. The double array is not a typo. */
const SYSTEM_KEY = [['system']]

function formatCoordinate(value: number): string {
  return value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
}

export function SiteLocationCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useSystemGetSiteLocation()
  const setLocation = useSystemSetSiteLocation()
  const detect = useSystemDetectSiteLocation()

  const [latitude, setLatitude] = useState('')
  const [longitude, setLongitude] = useState('')
  const [error, setError] = useState<string | null>(null)

  const location = query.data?.location ?? null

  // Re-seed the inputs whenever the stored value changes — including after a
  // detect, so the operator sees what landed rather than an empty box next to a
  // "derived" badge. Keyed on the coordinates, not the object: a refetch of the
  // same value must not wipe what the operator is typing.
  const storedLatitude = location?.latitude
  const storedLongitude = location?.longitude
  useEffect(() => {
    setLatitude(storedLatitude === undefined ? '' : formatCoordinate(storedLatitude))
    setLongitude(storedLongitude === undefined ? '' : formatCoordinate(storedLongitude))
  }, [storedLatitude, storedLongitude])

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: SYSTEM_KEY })
  }

  const seededLatitude = location === null ? '' : formatCoordinate(location.latitude)
  const seededLongitude = location === null ? '' : formatCoordinate(location.longitude)
  // Equal NUMBERS are clean: "45.10" typed over a stored 45.1 is not a change.
  const sameNumber = (typed: string, stored: string): boolean =>
    typed === stored || (typed.trim() !== '' && stored !== '' && Number(typed) === Number(stored))
  const dirty = !sameNumber(latitude, seededLatitude) || !sameNumber(longitude, seededLongitude)
  const requestPageSave = usePageSaveRequest()

  /** Why the typed coordinates cannot be saved, or null when they can. */
  const validate = (): string | null => {
    const lat = Number(latitude)
    const lng = Number(longitude)
    if (latitude.trim() === '' || longitude.trim() === '') {
      return t(
        'settings.siteLocationCard.enterBoth',
        'Enter both a latitude and a longitude, or press Clear.',
      )
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      return t(
        'settings.siteLocationCard.latitudeRange',
        'Latitude must be between -90 and 90 decimal degrees.',
      )
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      return t(
        'settings.siteLocationCard.longitudeRange',
        'Longitude must be between -180 and 180 decimal degrees.',
      )
    }
    return null
  }
  const problem = dirty ? (validate() ?? undefined) : undefined

  /** Writes the typed coordinates; rejects with the reason. */
  const save = async (): Promise<void> => {
    await setLocation.mutateAsync({
      latitude: Number(latitude),
      longitude: Number(longitude),
    })
    await invalidate()
  }
  const discard = (): void => {
    setError(null)
    setLatitude(seededLatitude)
    setLongitude(seededLongitude)
  }
  const hosted = usePageSaveSection('site-location', {
    label: t('settings.siteLocationCard.siteLocation', 'Site location'),
    pendingCount: dirty ? 1 : 0,
    problem,
    save,
    discard,
  })

  /** Enter in a coordinate field saves, like the form submit it replaced. */
  const onEnter = (event: React.KeyboardEvent): void => {
    if (event.key !== 'Enter' || !dirty || problem !== undefined) return
    event.preventDefault()
    if (hosted) requestPageSave?.()
    else
      void save().catch((err: unknown) =>
        setError(err instanceof Error ? err.message : String(err)),
      )
  }

  // save-discard: one-shot action buttons (Clear, Detect) — the draft above is what waits for Save.
  const onClear = async () => {
    setError(null)
    await setLocation.mutateAsync(null)
    await invalidate()
  }

  const onDetect = async () => {
    setError(null)
    await detect.mutateAsync()
    await invalidate()
  }

  const busy = setLocation.isPending || detect.isPending || query.isLoading

  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <MapPin className="h-4 w-4 mt-0.5 text-foreground-muted shrink-0" />
          <div>
            {/* Heading only. The paragraph that used to explain what the
                coordinates are FOR (sunrise/sunset for scene monitoring, the
                coarse UTC fallback when unset) was removed on the operator's
                request — it was long enough to bury the control. The behaviour
                it described is unchanged and documented in
                `docs/architecture/post-analysis.md`. */}
            <h3 className="text-sm font-medium">
              {t('settings.siteLocationCard.siteLocation', 'Site location')}
            </h3>
          </div>
        </div>
        {location !== null ? (
          <Badge variant={location.source === 'operator-set' ? 'success' : 'info'}>
            {location.source === 'operator-set'
              ? t('settings.siteLocationCard.setByYou', 'Set by you')
              : t('settings.siteLocationCard.derivedFromIp', 'Derived from IP')}
          </Badge>
        ) : (
          <Badge variant="warning">
            {t('settings.siteLocationCard.notConfigured', 'Not configured')}
          </Badge>
        )}
      </div>

      {location?.label !== undefined && location.label !== '' ? (
        <p className="text-xs text-foreground-muted">
          {t('settings.siteLocationCard.detectedNear', {
            place: location.label,
          })}
        </p>
      ) : null}

      {location === null && query.data?.derivationAttemptedAt !== null ? (
        <p className="text-xs text-warning">
          {t(
            'settings.siteLocationCard.automaticDetectionFromThePublic',
            'Automatic detection from the public IP did not succeed',
          )}
          {query.data?.derivationError !== null && query.data?.derivationError !== undefined
            ? `: ${query.data.derivationError}`
            : '.'}{' '}
          {t(
            'settings.siteLocationCard.itIsNotRetriedOn',
            'It is not retried on its own — enter the coordinates, or press Detect.',
          )}
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-foreground-muted">
            {t('settings.siteLocationCard.latitude', 'Latitude')}
          </span>
          <Input
            className="w-40"
            value={latitude}
            inputMode="decimal"
            placeholder="40.851800"
            onChange={(e) => setLatitude(e.target.value)}
            onKeyDown={onEnter}
            aria-label={t('settings.siteLocationCard.latitude', 'Latitude')}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-foreground-muted">
            {t('settings.siteLocationCard.longitude', 'Longitude')}
          </span>
          <Input
            className="w-40"
            value={longitude}
            inputMode="decimal"
            placeholder="14.268100"
            onChange={(e) => setLongitude(e.target.value)}
            onKeyDown={onEnter}
            aria-label={t('settings.siteLocationCard.longitude', 'Longitude')}
          />
        </label>
        <Button type="button" variant="ghost" disabled={busy} onClick={onDetect}>
          <RefreshCw className="h-3.5 w-3.5 mr-1" />
          {t('settings.siteLocationCard.detectFromIp', 'Detect from IP')}
        </Button>
        {location !== null ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={onClear}>
            {t('settings.siteLocationCard.clear', 'Clear')}
          </Button>
        ) : null}
      </div>

      {error !== null ? <p className="text-xs text-danger">{error}</p> : null}
      {hosted ? null : (
        <FormSaveBar
          pendingCount={dirty ? 1 : 0}
          saving={setLocation.isPending}
          problem={problem}
          onSave={() =>
            void save().catch((err: unknown) =>
              setError(err instanceof Error ? err.message : String(err)),
            )
          }
          onDiscard={discard}
        />
      )}
      <p className="text-xs text-foreground-muted">
        {t(
          'settings.siteLocationCard.wgs84DecimalDegreesDetectAsks',
          'WGS84 decimal degrees. Detect asks a public geo-IP service once and will not overwrite a value you typed — clear it first.',
        )}
      </p>
    </Card>
  )
}
