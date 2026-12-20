/**
 * Map provider — the hub's one client of the tile service (planning#1383, `docs/architecture/maps.md`).
 *
 * Hub-only, in its own runner. Two data-plane routes (`tiles`, `static`), one bounded disk cache
 * under the addon's data directory, two cluster settings (tile address, credit line) that default
 * to the public OpenStreetMap service.
 */
import { join } from 'node:path'
import {
  type AddonInitResult,
  BaseAddon,
  type ConfigUISchema,
  mapProviderCapability,
} from '@dominevo/types'
import { z } from 'zod'
import { BoundedDiskCache } from './bounded-disk-cache.js'
import { createStaticPlaneHandler, createTilePlaneHandler } from './map-planes.js'
import { createMapProvider } from './map-provider-service.js'
import { StaticTickets } from './static-tickets.js'
import { TileClient } from './tile-client.js'
import { isTileTemplate, MAX_TILE_ZOOM } from './tile-math.js'

export const DEFAULT_MAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const DEFAULT_MAP_ATTRIBUTION = '© OpenStreetMap contributors'
/** Tiles are small; this keeps a city's worth for a long time without growing without bound. */
export const TILE_CACHE_MAX_BYTES: number = 256 * 1024 * 1024
const PICTURE_CACHE_MAX_BYTES = 64 * 1024 * 1024

const MapSettingsSchema = z.object({
  tileUrl: z.string().optional(),
  attribution: z.string().optional(),
})

function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

export class MapProviderAddon extends BaseAddon<Record<string, unknown>> {
  readonly id: string = 'map-provider'

  constructor() {
    super({})
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['map-provider']
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    if (cap !== 'map-provider') return null
    return this.schema({
      sections: [
        {
          id: 'map-provider',
          title: 'Map',
          titleKey: 'server:globalSettings.s_map-provider.title',
          description:
            'Where the maps get their tiles. The hub fetches and keeps them; no viewer or phone ever contacts the tile host.',
          descriptionKey: 'server:globalSettings.s_map-provider.description',
          fields: [
            {
              key: 'tileUrl',
              type: 'text' as const,
              label: 'Map tile URL',
              labelKey: 'server:globalSettings.s_map-provider.tileUrl.label',
              description:
                'Raster tile URL with {z}, {x} and {y}. The tile host sees the hub and the area people look at.',
              descriptionKey: 'server:globalSettings.s_map-provider.tileUrl.description',
              default: DEFAULT_MAP_TILE_URL,
            },
            {
              key: 'attribution',
              type: 'text' as const,
              label: 'Map attribution',
              labelKey: 'server:globalSettings.s_map-provider.attribution.label',
              description: 'Credit shown on every map. Keep what your tile provider requires.',
              descriptionKey: 'server:globalSettings.s_map-provider.attribution.description',
              default: DEFAULT_MAP_ATTRIBUTION,
            },
          ],
        },
      ],
    })
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    const { logger, dataPlane } = this.ctx
    const settings = this.clusterSettings('map-provider', MapSettingsSchema)
    let warnedTemplate: string | null = null
    const readTemplate = async (): Promise<string> => {
      const configured = textOr((await settings.get()).tileUrl, DEFAULT_MAP_TILE_URL)
      if (isTileTemplate(configured)) return configured
      if (warnedTemplate !== configured) {
        warnedTemplate = configured
        logger.warn('map: the configured tile URL is not a tile template, the default is used', {
          meta: { hasPlaceholders: configured.includes('{z}') },
        })
      }
      return DEFAULT_MAP_TILE_URL
    }
    const readAttribution = async (): Promise<string> =>
      textOr((await settings.get()).attribution, DEFAULT_MAP_ATTRIBUTION)

    const now = (): number => Date.now()
    const tiles = new TileClient({
      cache: new BoundedDiskCache({
        dir: join(this.ctx.dataDir, 'tiles', 'tile'),
        maxBytes: TILE_CACHE_MAX_BYTES,
        now,
      }),
      fetchFn: fetch,
      readTemplate,
      logger: logger.child('tiles'),
    })
    const pictures = new BoundedDiskCache({
      dir: join(this.ctx.dataDir, 'tiles', 'picture'),
      maxBytes: PICTURE_CACHE_MAX_BYTES,
      now,
    })
    const tickets = new StaticTickets(now)

    if (dataPlane === undefined) {
      logger.warn('map-provider: no data plane, tiles and pictures cannot be served over HTTP')
    } else {
      await dataPlane.serve({
        prefix: 'tiles',
        access: 'viewer',
        handler: createTilePlaneHandler({ tiles, maxZoom: MAX_TILE_ZOOM, logger: logger.child('tiles') }),
      })
      await dataPlane.serve({
        prefix: 'static',
        access: 'viewer',
        // A watch or a widget reads its picture with the device credential its person issued.
        deviceExtension: true,
        handler: createStaticPlaneHandler({ tickets, pictures, logger: logger.child('static') }),
      })
    }
    const provider = createMapProvider({
      tiles,
      pictures,
      tickets,
      readAttribution,
      readTemplate,
      now,
      logger: logger.child('map-provider'),
    })
    logger.info('map-provider started')
    return { providers: [{ capability: mapProviderCapability, provider }] }
  }
}

export default MapProviderAddon
