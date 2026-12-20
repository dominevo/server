import * as L from 'leaflet'
import { Crosshair, LocateFixed } from 'lucide-react'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import type { GeoSearchHit } from '@dominevo/types'
import { useUiText, type UiTextFn } from '../../contexts/ui-text'
import { useGeocoderSearch } from '../../generated/system-hooks'
import { Button } from '../../primitives/button'
import { IconButton } from '../../primitives/icon-button'
import { Input } from '../../primitives/input'
import { uiLocale } from './reverse-geocode'
import { clampRadiusM, DEFAULT_RADIUS_M, distanceM, eastOf } from './geo'

export interface GeoPointValue {
  latitude: number
  longitude: number
  radiusM: number | null
}

export interface GeoMarker {
  id: string
  latitude: number
  longitude: number
  /** Unknown accuracy draws the dot only, never a circle. */
  accuracyM: number | null
  label: string
  /** The marker the surrounding list has picked: drawn larger and in the warning tone, above the others. */
  selected?: boolean
}

export interface GeoPointPickerLabels {
  search: string
  searchPlaceholder: string
  noResults: string
  searchFailed: string
  searching: string
  /** Names the geocoder's host. */
  searchPrivacy: (host: string) => string
  useMyPosition: string
  locating: string
  locateInsecure: string
  locateDenied: string
  locateUnavailable: string
  locateTimeout: string
  /** The button that brings the map back to the point after a pan or a zoom. */
  resetView: string
}

export interface GeoPointPickerProps {
  value: GeoPointValue | null
  onChange?: (value: GeoPointValue) => void
  readOnly?: boolean
  markers?: readonly GeoMarker[]
  /** The id of a marker to bring into view; the map recentres on it each time this changes. Never moves `value`. */
  focusMarkerId?: string | null
  tileUrl: string
  attribution: string
  /**
   * The host the hub's geocoder sends searches to. The address search is offered only when set
   * (address lookup on); the browser never contacts it, the hub does.
   */
  geocoderHost?: string | null
  /**
   * Offer "Use current position", which asks the BROWSER where it is. Off by default: it belongs
   * to placing something new, never to a position that is already stored (a device's own fix, a
   * saved place). A read-only map never offers it.
   */
  locate?: boolean
  labels?: Partial<GeoPointPickerLabels>
}

function defaultLabels(t: UiTextFn): GeoPointPickerLabels {
  return {
    search: t('uiLibrary.geoPicker.search', 'Search'),
    searchPlaceholder: t('uiLibrary.geoPicker.searchPlaceholder', 'Search an address'),
    noResults: t('uiLibrary.geoPicker.noResults', 'No results'),
    searchFailed: t('uiLibrary.geoPicker.searchFailed', 'Search failed'),
    searching: t('uiLibrary.geoPicker.searching', 'Searching…'),
    searchPrivacy: (host) =>
      t('uiLibrary.geoPicker.searchPrivacy', 'The address you search for is sent to {{host}}.', {
        host,
      }),
    useMyPosition: t('uiLibrary.geoPicker.useMyPosition', 'Use current position'),
    locating: t('uiLibrary.geoPicker.locating', 'Locating…'),
    locateInsecure: t(
      'uiLibrary.geoPicker.locateInsecure',
      'Your browser only shares its position on a secure (HTTPS) page.',
    ),
    locateDenied: t(
      'uiLibrary.geoPicker.locateDenied',
      'Location access was denied. Allow it for this site in your browser settings.',
    ),
    locateUnavailable: t(
      'uiLibrary.geoPicker.locateUnavailable',
      'Your position could not be determined.',
    ),
    locateTimeout: t(
      'uiLibrary.geoPicker.locateTimeout',
      'Finding your position took too long. Try again.',
    ),
    resetView: t('uiLibrary.geoPicker.resetView', 'Back to the position'),
  }
}

const LOCATE_TIMEOUT_MS = 10_000

function geolocationAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'geolocation' in navigator
}

// One stable empty list: a fresh `[]` per render would redraw the layers and kill a handle drag.
const NO_MARKERS: readonly GeoMarker[] = Object.freeze([])

const FALLBACK_VIEW: L.LatLngTuple = [20, 0]
const POINT_ZOOM = 16
const FRAME_PADDING: L.PointTuple = [24, 24]

/** A theme token as the browser resolves it right now (light or dark). */
function token(name: string): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim()
  return raw === '' ? 'currentColor' : raw
}

/** Re-render when the theme flips, so the overlay is redrawn with the new token values. */
function useThemeTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const observer = new MutationObserver(() => setTick((n) => n + 1))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    })
    return () => observer.disconnect()
  }, [])
  return tick
}

function GeocoderSearch(props: {
  host: string
  labels: GeoPointPickerLabels
  onPick: (hit: GeoSearchHit) => void
}): ReactElement {
  const { host, labels, onPick } = props
  const [query, setQuery] = useState('')
  // The query that was SUBMITTED: typing asks nothing (one request per press, no search-as-you-type).
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const answer = useGeocoderSearch(
    { query: submitted ?? '', locale: uiLocale(), limit: 5 },
    { enabled: submitted !== null, staleTime: 5 * 60_000 },
  )
  const pending = submitted !== null && answer.isFetching
  const failed = answer.isError || (answer.data !== undefined && answer.data.state !== 'ok')
  const hits =
    submitted !== null && !dismissed && answer.data?.state === 'ok' ? answer.data.results : null

  return (
    <div className="flex flex-col gap-1">
      <form
        role="search"
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!pending && query.trim() !== '') {
            setDismissed(false)
            setSubmitted(query.trim())
          }
        }}
      >
        <Input
          type="search"
          value={query}
          placeholder={labels.searchPlaceholder}
          aria-label={labels.search}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? labels.searching : labels.search}
        </Button>
      </form>
      <p className="text-xs text-foreground-muted">{labels.searchPrivacy(host)}</p>
      {failed && <p className="text-xs text-danger">{labels.searchFailed}</p>}
      {hits !== null && hits.length === 0 && (
        <p className="text-xs text-foreground-muted">{labels.noResults}</p>
      )}
      {hits !== null && hits.length > 0 && (
        <ul className="rounded-md border border-border bg-surface">
          {hits.map((hit) => (
            <li key={`${hit.latitude},${hit.longitude},${hit.displayName}`}>
              <Button
                type="button"
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  setDismissed(true)
                  onPick(hit)
                }}
              >
                {hit.displayName}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type LocateProblem = 'insecure' | 'denied' | 'unavailable' | 'timeout'

function LocateButton(props: {
  labels: GeoPointPickerLabels
  onFix: (latitude: number, longitude: number) => void
}): ReactElement {
  const { labels, onFix } = props
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<LocateProblem | null>(null)

  const locate = (): void => {
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setProblem('insecure')
      return
    }
    setProblem(null)
    setPending(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPending(false)
        onFix(pos.coords.latitude, pos.coords.longitude)
      },
      (err) => {
        setPending(false)
        setProblem(err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable')
      },
      { enableHighAccuracy: true, timeout: LOCATE_TIMEOUT_MS, maximumAge: 0 },
    )
  }

  const message =
    problem === 'insecure'
      ? labels.locateInsecure
      : problem === 'denied'
        ? labels.locateDenied
        : problem === 'timeout'
          ? labels.locateTimeout
          : problem === 'unavailable'
            ? labels.locateUnavailable
            : null

  return (
    <div className="flex flex-col gap-1">
      <div>
        <Button type="button" variant="secondary" disabled={pending} onClick={locate}>
          <LocateFixed className="h-4 w-4" aria-hidden="true" />
          {pending ? labels.locating : labels.useMyPosition}
        </Button>
      </div>
      {message !== null && (
        <p role="alert" className="text-xs text-danger">
          {message}
        </p>
      )}
    </div>
  )
}

export function GeoPointPicker(props: GeoPointPickerProps): ReactElement {
  const {
    value,
    readOnly = false,
    markers = NO_MARKERS,
    focusMarkerId = null,
    tileUrl,
    attribution,
    geocoderHost,
    locate = false,
  } = props
  const t = useUiText()
  const labels: GeoPointPickerLabels = { ...defaultLabels(t), ...props.labels }
  const hostRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const overlayRef = useRef<L.LayerGroup | null>(null)
  // The value's radius ring, when it has one: the reset button frames it whole.
  const ringRef = useRef<L.Circle | null>(null)
  // The map handlers outlive a render; they read the latest props through this ref.
  const latest = useRef(props)
  latest.current = props
  const themeTick = useThemeTick()
  const framed = useRef(false)

  useEffect(() => {
    const host = hostRef.current
    if (host === null) return
    const map = L.map(host, { attributionControl: true, zoomControl: true })
    map.attributionControl?.setPrefix(false)
    L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(map)
    const overlay = L.layerGroup().addTo(map)
    map.setView(FALLBACK_VIEW, 2)
    map.on('click', (e: L.LeafletMouseEvent) => {
      const { onChange, readOnly: ro, value: current } = latest.current
      if (ro === true || onChange === undefined) return
      onChange({
        latitude: e.latlng.lat,
        longitude: e.latlng.lng,
        radiusM: current?.radiusM ?? DEFAULT_RADIUS_M,
      })
    })
    mapRef.current = map
    overlayRef.current = overlay
    framed.current = false
    return () => {
      map.off()
      map.remove()
      mapRef.current = null
      overlayRef.current = null
    }
  }, [tileUrl, attribution])

  useEffect(() => {
    const map = mapRef.current
    const overlay = overlayRef.current
    if (map === null || overlay === null) return
    overlay.clearLayers()
    ringRef.current = null
    const primary = token('primary')
    const info = token('info')

    if (value !== null) {
      const center: L.LatLngTuple = [value.latitude, value.longitude]
      L.circleMarker(center, {
        radius: 7,
        color: token('background'),
        weight: 2,
        fillColor: primary,
        fillOpacity: 1,
        interactive: false,
      }).addTo(overlay)
      if (value.radiusM !== null) {
        const ring = L.circle(center, {
          radius: value.radiusM,
          color: primary,
          weight: 2,
          fillColor: primary,
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(overlay)
        ringRef.current = ring
        if (!readOnly) {
          const origin = { latitude: value.latitude, longitude: value.longitude }
          const at = eastOf(origin, value.radiusM)
          const handle = L.marker([at.latitude, at.longitude], {
            draggable: true,
            icon: L.divIcon({ className: 'geo-point-picker-handle', iconSize: [16, 16] }),
          }).addTo(overlay)
          const radiusOf = (): number => {
            const p = handle.getLatLng()
            return clampRadiusM(distanceM(origin, { latitude: p.lat, longitude: p.lng }))
          }
          handle.on('drag', () => ring.setRadius(radiusOf()))
          handle.on('dragend', () => {
            const radiusM = radiusOf()
            const snapped = eastOf(origin, radiusM)
            handle.setLatLng([snapped.latitude, snapped.longitude])
            latest.current.onChange?.({ ...origin, radiusM })
          })
        }
      }
      // A picked marker holds the view: the redraw that marks it must not pull the map back to the point.
      if (latest.current.focusMarkerId == null && !map.getBounds().contains(center))
        map.panTo(center)
    }

    for (const m of markers) {
      const at: L.LatLngTuple = [m.latitude, m.longitude]
      if (m.accuracyM !== null) {
        L.circle(at, {
          radius: m.accuracyM,
          color: info,
          weight: 1,
          fillColor: info,
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(overlay)
      }
      const picked = m.selected === true
      const tone = picked ? token('warning') : info
      const dot = L.circleMarker(at, {
        radius: picked ? 9 : 6,
        color: token('background'),
        weight: 2,
        fillColor: tone,
        fillOpacity: 1,
      })
        .bindTooltip(m.label)
        .addTo(overlay)
      if (picked) dot.bringToFront()
    }
  }, [value, markers, readOnly, themeTick, tileUrl, attribution])

  // Frame the data once, when the map first has something to show.
  useEffect(() => {
    const map = mapRef.current
    if (map === null || framed.current) return
    if (value !== null) {
      map.setView([value.latitude, value.longitude], POINT_ZOOM)
      framed.current = true
    } else if (markers.length > 0) {
      map.fitBounds(L.latLngBounds(markers.map((m): L.LatLngTuple => [m.latitude, m.longitude])), {
        maxZoom: POINT_ZOOM,
        padding: FRAME_PADDING,
      })
      framed.current = true
    }
  }, [value, markers, tileUrl, attribution])

  // A marker the list picked comes into view; the current position and the zoom the operator chose stay.
  useEffect(() => {
    const map = mapRef.current
    if (map === null || focusMarkerId === null) return
    const target = latest.current.markers?.find((m) => m.id === focusMarkerId)
    if (target === undefined) return
    map.setView([target.latitude, target.longitude], Math.max(map.getZoom(), POINT_ZOOM))
    framed.current = true
  }, [focusMarkerId, tileUrl, attribution])

  // Centre the map; a read-only map only moves, an editable one also takes the point.
  const goTo = (latitude: number, longitude: number): void => {
    mapRef.current?.setView([latitude, longitude], POINT_ZOOM)
    framed.current = true
    if (!readOnly) {
      props.onChange?.({ latitude, longitude, radiusM: value?.radiusM ?? DEFAULT_RADIUS_M })
    }
  }
  const pick = (hit: GeoSearchHit): void => goTo(hit.latitude, hit.longitude)

  // Back to what the map is about, after a pan or a zoom: the point (its whole ring when it has
  // one), else the markers. It moves the view only; the value is never touched.
  const canResetView = value !== null || markers.length > 0
  const resetView = (): void => {
    const map = mapRef.current
    if (map === null) return
    if (value === null) {
      if (markers.length === 0) return
      map.fitBounds(L.latLngBounds(markers.map((m): L.LatLngTuple => [m.latitude, m.longitude])), {
        maxZoom: POINT_ZOOM,
        padding: FRAME_PADDING,
      })
      return
    }
    const ring = ringRef.current
    if (ring === null) map.setView([value.latitude, value.longitude], POINT_ZOOM)
    else
      map.fitBounds(ring.getBounds(), {
        maxZoom: POINT_ZOOM,
        padding: FRAME_PADDING,
      })
  }

  return (
    <div className="flex flex-col gap-2">
      {geocoderHost !== undefined && geocoderHost !== null && geocoderHost !== '' && (
        <GeocoderSearch host={geocoderHost} labels={labels} onPick={pick} />
      )}
      {locate && !readOnly && geolocationAvailable() && (
        <LocateButton labels={labels} onFix={goTo} />
      )}
      <div className="relative">
        <div
          ref={hostRef}
          className="relative z-0 h-72 w-full overflow-hidden rounded-md border border-border bg-surface"
        />
        {canResetView && (
          <div className="absolute right-2 top-2 z-10">
            <IconButton
              type="button"
              variant="outline"
              size="sm"
              icon={Crosshair}
              aria-label={labels.resetView}
              className="bg-surface"
              data-testid="geo-reset-view"
              onClick={resetView}
            />
          </div>
        )}
      </div>
    </div>
  )
}
