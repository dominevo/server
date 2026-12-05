import * as L from 'leaflet'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { Button } from '../../primitives/button'
import { Input } from '../../primitives/input'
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
}

export interface GeoPointPickerLabels {
  search: string
  searchPlaceholder: string
  noResults: string
  searchFailed: string
}

export interface GeoPointPickerProps {
  value: GeoPointValue | null
  onChange?: (value: GeoPointValue) => void
  readOnly?: boolean
  markers?: readonly GeoMarker[]
  tileUrl: string
  attribution: string
  /** Nominatim-style endpoint; the address search is shown only when set. */
  geocoderUrl?: string | null
  labels?: Partial<GeoPointPickerLabels>
}

const DEFAULT_LABELS: GeoPointPickerLabels = {
  search: 'Search',
  searchPlaceholder: 'Search an address',
  noResults: 'No results',
  searchFailed: 'Search failed',
}

const GeocoderHits = z.array(
  z.object({ display_name: z.string(), lat: z.coerce.number(), lon: z.coerce.number() }),
)
type GeocoderHit = z.infer<typeof GeocoderHits>[number]

// One stable empty list: a fresh `[]` per render would redraw the layers and kill a handle drag.
const NO_MARKERS: readonly GeoMarker[] = Object.freeze([])

const FALLBACK_VIEW: L.LatLngTuple = [20, 0]
const POINT_ZOOM = 16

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
  url: string
  labels: GeoPointPickerLabels
  onPick: (hit: GeocoderHit) => void
}): ReactElement {
  const { url, labels, onPick } = props
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<GeocoderHit[] | null>(null)
  const [failed, setFailed] = useState(false)

  const search = async (): Promise<void> => {
    try {
      const target = new URL(url)
      target.searchParams.set('q', query.trim())
      target.searchParams.set('format', 'json')
      const res = await fetch(target.toString())
      if (!res.ok) throw new Error(`geocoder ${res.status}`)
      setHits(GeocoderHits.parse(await res.json()))
      setFailed(false)
    } catch {
      setHits(null)
      setFailed(true)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <form
        role="search"
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (query.trim() !== '') void search()
        }}
      >
        <Input
          type="search"
          value={query}
          placeholder={labels.searchPlaceholder}
          aria-label={labels.search}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" variant="secondary">
          {labels.search}
        </Button>
      </form>
      {failed && <p className="text-xs text-danger">{labels.searchFailed}</p>}
      {hits !== null && hits.length === 0 && (
        <p className="text-xs text-foreground-muted">{labels.noResults}</p>
      )}
      {hits !== null && hits.length > 0 && (
        <ul className="rounded-md border border-border bg-surface">
          {hits.map((hit) => (
            <li key={`${hit.lat},${hit.lon},${hit.display_name}`}>
              <Button
                type="button"
                variant="ghost"
                className="w-full justify-start"
                onClick={() => {
                  setHits(null)
                  onPick(hit)
                }}
              >
                {hit.display_name}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function GeoPointPicker(props: GeoPointPickerProps): ReactElement {
  const { value, readOnly = false, markers = NO_MARKERS, tileUrl, attribution, geocoderUrl } = props
  const labels: GeoPointPickerLabels = { ...DEFAULT_LABELS, ...props.labels }
  const hostRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const overlayRef = useRef<L.LayerGroup | null>(null)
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
      if (!map.getBounds().contains(center)) map.panTo(center)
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
      L.circleMarker(at, {
        radius: 6,
        color: token('background'),
        weight: 2,
        fillColor: info,
        fillOpacity: 1,
      })
        .bindTooltip(m.label)
        .addTo(overlay)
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
        padding: [24, 24],
      })
      framed.current = true
    }
  }, [value, markers, tileUrl, attribution])

  const pick = (hit: GeocoderHit): void => {
    mapRef.current?.setView([hit.lat, hit.lon], POINT_ZOOM)
    framed.current = true
    if (!readOnly) {
      props.onChange?.({
        latitude: hit.lat,
        longitude: hit.lon,
        radiusM: value?.radiusM ?? DEFAULT_RADIUS_M,
      })
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {geocoderUrl !== undefined && geocoderUrl !== null && geocoderUrl !== '' && (
        <GeocoderSearch url={geocoderUrl} labels={labels} onPick={pick} />
      )}
      <div
        ref={hostRef}
        className="relative z-0 h-72 w-full overflow-hidden rounded-md border border-border bg-surface"
      />
    </div>
  )
}
