/**
 * The map provider: tile configuration for the maps, and rendered pictures for the surfaces that
 * cannot run one (planning#1383). A picture is cached by a hash of everything that shapes its
 * pixels (request, credit line, tile service), so the same ask is rendered once.
 */
import { createHash } from 'node:crypto'
import {
  type CapCaller,
  type IMapProviderProvider,
  type IScopedLogger,
  MAP_PROVIDER_STATIC_PATH,
  MAP_PROVIDER_TILE_PATH,
  type StaticMapRequest,
  type StaticMapResult,
  StaticMapRequestSchema,
} from '@dominevo/types'
import type { BoundedDiskCache } from './bounded-disk-cache.js'
import { renderStaticMap } from './static-map.js'
import type { StaticTickets } from './static-tickets.js'
import type { TileClient } from './tile-client.js'
import { MAX_TILE_ZOOM, TILE_SIZE_PX } from './tile-math.js'

/** A rendered picture is kept this long; the tiles under it have their own ages. */
export const PICTURE_TTL_MS: number = 6 * 60 * 60 * 1_000

export interface MapProviderDeps {
  readonly tiles: TileClient
  readonly pictures: BoundedDiskCache
  readonly tickets: StaticTickets
  /** The credit line the operator configured. */
  readonly readAttribution: () => Promise<string>
  /** Identifies the tile service in a picture's cache key. */
  readonly readTemplate: () => Promise<string>
  readonly now: () => number
  readonly logger: IScopedLogger
}

export function pictureKeyOf(
  request: StaticMapRequest,
  attribution: string,
  template: string,
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify({ v: 1, request, attribution, template }))
    .digest('base64url')
  return `s-${digest}`
}

export function createMapProvider(deps: MapProviderDeps): IMapProviderProvider {
  return {
    getMapConfig: async () => ({
      tileUrlTemplate: `${MAP_PROVIDER_TILE_PATH}/{z}/{x}/{y}`,
      attribution: await deps.readAttribution(),
      maxZoom: MAX_TILE_ZOOM,
      tileSizePx: TILE_SIZE_PX,
    }),

    renderStaticMap: async (
      input: StaticMapRequest & { readonly caller?: CapCaller },
    ): Promise<StaticMapResult> => {
      const { caller, ...rest } = input
      const request = StaticMapRequestSchema.parse(rest)
      const attribution = await deps.readAttribution()
      const key = pictureKeyOf(request, attribution, await deps.readTemplate())
      const width = request.widthPx * request.scale
      const height = request.heightPx * request.scale
      if ((await deps.pictures.get(key)) === null) {
        const drawn = await renderStaticMap(request, {
          tiles: deps.tiles,
          attribution,
          maxZoom: MAX_TILE_ZOOM,
        })
        if (!drawn.ok) {
          if (drawn.reason === 'failed') {
            deps.logger.warn('map picture could not be rendered: a tile is missing', {
              meta: { widthPx: request.widthPx, heightPx: request.heightPx },
            })
          }
          return { state: drawn.reason }
        }
        await deps.pictures.put(key, drawn.png, 'image/png', PICTURE_TTL_MS)
      }
      const ticket = deps.tickets.mint({ pictureKey: key, userId: caller?.userId ?? null })
      return {
        state: 'ok',
        path: `${MAP_PROVIDER_STATIC_PATH}/${ticket.id}`,
        expiresAt: ticket.expiresAt,
        width,
        height,
      }
    },
  }
}
