import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `map-provider` — where the map's pictures come from (planning#1383).
 *
 * The HUB is the only client of the tile service. It proxies and caches tiles under
 * `GET /addon/map-provider/tiles/<z>/<x>/<y>` (signed-in; the tile host sees the hub, never a
 * viewer), so a browser map and a phone WebView draw from `getMapConfig().tileUrlTemplate`. A
 * native surface that cannot run Leaflet (a watch, a widget, a notification) asks for a rendered
 * picture instead: {@link renderStaticMap} composes the cached tiles, the markers and the
 * attribution into one image and hands back a one-shot path of the gated image route
 * `GET /addon/map-provider/static/<ticket>`. Bytes never travel over the capability call.
 */

export const MAP_PROVIDER_TILE_PATH = '/addon/map-provider/tiles'
export const MAP_PROVIDER_STATIC_PATH = '/addon/map-provider/static'

export const MapConfigSchema = z.object({
  /** The hub's own tile path with `{z}`, `{x}`, `{y}`; never the tile host's address. */
  tileUrlTemplate: z.string(),
  attribution: z.string(),
  maxZoom: z.number().int(),
  tileSizePx: z.number().int(),
})
export type MapConfig = z.infer<typeof MapConfigSchema>

export const MapPointSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
})
export type MapPoint = z.infer<typeof MapPointSchema>

export const MAP_MARKER_KINDS = ['current', 'stay', 'selected'] as const
export const MapMarkerSchema = MapPointSchema.extend({ kind: z.enum(MAP_MARKER_KINDS) })
export type MapMarker = z.infer<typeof MapMarkerSchema>

/** Which part of the world the picture shows. */
export const StaticMapViewSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('center'),
    center: MapPointSchema,
    zoom: z.number().int().min(0).max(19),
  }),
  /** The zoom and centre that fit every marker (one marker: a street-level view). */
  z.object({ kind: z.literal('fit-markers') }),
])
export type StaticMapView = z.infer<typeof StaticMapViewSchema>

/** Bounds of a rendered picture, in CSS pixels before `scale`. */
export const STATIC_MAP_MIN_SIDE_PX = 64
export const STATIC_MAP_MAX_SIDE_PX = 1024
export const STATIC_MAP_MAX_MARKERS = 50

export const StaticMapRequestSchema = z.object({
  view: StaticMapViewSchema,
  widthPx: z.number().int().min(STATIC_MAP_MIN_SIDE_PX).max(STATIC_MAP_MAX_SIDE_PX),
  heightPx: z.number().int().min(STATIC_MAP_MIN_SIDE_PX).max(STATIC_MAP_MAX_SIDE_PX),
  /** 2 renders the tiles one zoom level deeper, for a dense screen. */
  scale: z.union([z.literal(1), z.literal(2)]).default(1),
  theme: z.enum(['light', 'dark']).default('light'),
  markers: z.array(MapMarkerSchema).max(STATIC_MAP_MAX_MARKERS).default([]),
})
export type StaticMapRequest = z.infer<typeof StaticMapRequestSchema>

export const StaticMapResultSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ok'),
    /** The one-shot image path under the hub (`/addon/map-provider/static/<ticket>`). */
    path: z.string(),
    expiresAt: z.number(),
    /** The picture's size in device pixels (`widthPx * scale`). */
    width: z.number().int(),
    height: z.number().int(),
  }),
  /** The request names no markers to fit, or its view cannot be drawn. */
  z.object({ state: z.literal('invalid') }),
  /** A tile the picture needs could not be had. */
  z.object({ state: z.literal('failed') }),
])
export type StaticMapResult = z.infer<typeof StaticMapResultSchema>

export const mapProviderCapability = {
  name: 'map-provider',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The tile path a map draws from, its credit line and the deepest zoom. */
    getMapConfig: method(z.object({}), MapConfigSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
    }),
    /**
     * A picture of the map for a surface that cannot run Leaflet: tiles, markers and the credit
     * line, rendered by the hub and cached by request. Answers a one-shot path of the gated image
     * route, never bytes. The ticket is bound to the person who asked.
     */
    renderStaticMap: method(StaticMapRequestSchema, StaticMapResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
      systemCaller: true,
      timeoutMs: 30_000,
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.CLUSTER },
} as const satisfies CapabilityDefinition

export type IMapProviderProvider = InferProvider<typeof mapProviderCapability>
