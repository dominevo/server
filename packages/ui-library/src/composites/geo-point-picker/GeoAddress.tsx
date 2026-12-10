/**
 * The address of a position, in words. It asks the configured geocoder for the address of the
 * coordinates it is given (a device's last reported fix, a place's centre) and says, apart, that
 * it is still asking, the address, that the geocoder knows none, or that the lookup failed. It
 * never asks the browser where it is. Without a position or without a geocoder it draws nothing;
 * a geocoder it cannot ask for an address gets one line saying so.
 *
 * Leaflet-free on purpose: a dialog shows it without loading the map chunk.
 */
import type { ReactElement } from 'react'
import { useUiText, type UiTextFn } from '../../contexts/ui-text'
import { reverseGeocodeHost, useResolvedAddress, type ResolvedAddress } from './reverse-geocode'

export interface GeoAddressLabels {
  resolving: string
  none: string
  failed: string
  /** The configured address service has no reverse lookup. */
  unsupported: string
  /** Names the geocoder's host. */
  privacy: (host: string) => string
}

export interface GeoAddressProps {
  /** Nominatim-style search endpoint (`places.getMapSettings().geocoderUrl`); null = lookups off. */
  readonly geocoderUrl: string | null | undefined
  /** Null = no position known: nothing is asked and nothing is drawn. */
  readonly latitude: number | null
  readonly longitude: number | null
  readonly labels?: Partial<GeoAddressLabels>
}

function defaultLabels(t: UiTextFn): GeoAddressLabels {
  return {
    resolving: t('uiLibrary.geoAddress.resolving', 'Looking up the address…'),
    none: t('uiLibrary.geoAddress.none', 'No address is known for this position.'),
    failed: t('uiLibrary.geoAddress.failed', 'The address could not be looked up.'),
    unsupported: t(
      'uiLibrary.geoAddress.unsupported',
      'The configured address service cannot look up the address of a position.',
    ),
    privacy: (host) =>
      t('uiLibrary.geoAddress.privacy', 'This position is sent to {{host}} to find its address.', {
        host,
      }),
  }
}

function AddressLine(props: {
  readonly address: Exclude<ResolvedAddress, { kind: 'off' }>
  readonly labels: GeoAddressLabels
}): ReactElement {
  const { address, labels } = props
  switch (address.kind) {
    case 'pending':
      return <p className="text-sm text-foreground-muted">{labels.resolving}</p>
    case 'found':
      return <p className="text-sm text-foreground">{address.address}</p>
    case 'none':
      return <p className="text-sm text-foreground-muted">{labels.none}</p>
    case 'unsupported':
      return <p className="text-sm text-foreground-muted">{labels.unsupported}</p>
    case 'failed':
      return (
        <p role="alert" className="text-sm text-warning">
          {labels.failed}
        </p>
      )
  }
}

export function GeoAddress({
  geocoderUrl,
  latitude,
  longitude,
  labels: overrides,
}: GeoAddressProps): ReactElement | null {
  const t = useUiText()
  const labels: GeoAddressLabels = { ...defaultLabels(t), ...overrides }
  const point = latitude === null || longitude === null ? null : { latitude, longitude }
  const address = useResolvedAddress(geocoderUrl, point)
  const host = reverseGeocodeHost(geocoderUrl)
  if (address.kind === 'off') return null
  return (
    <div className="flex flex-col gap-0.5" data-testid="geo-address" data-state={address.kind}>
      <AddressLine address={address} labels={labels} />
      {host !== null && <p className="text-xs text-foreground-subtle">{labels.privacy(host)}</p>}
    </div>
  )
}
