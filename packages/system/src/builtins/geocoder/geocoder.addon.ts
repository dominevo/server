/**
 * Geocoder — the hub's one client of the address service (planning#1383, `docs/architecture/maps.md`).
 *
 * Hub-only, in its own runner. The service address is the cap's one cluster setting: blank turns
 * address lookups off, an absent value is the public service.
 */
import {
  type AddonInitResult,
  BaseAddon,
  type ConfigUISchema,
  geocoderCapability,
} from '@dominevo/types'
import { z } from 'zod'
import { geocoderRecordKinds } from './geocoder-records.js'
import { createGeocoderService } from './geocoder-service.js'
import { DEFAULT_GEOCODER_URL, GEOCODER_MAX_PENDING, GEOCODER_MIN_SPACING_MS } from './nominatim.js'
import { SpacedQueue } from './spaced-queue.js'

const GeocoderSettingsSchema = z.object({ url: z.string().optional() })

export class GeocoderAddon extends BaseAddon<Record<string, unknown>> {
  readonly id: string = 'geocoder'

  constructor() {
    super({})
  }

  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['geocoder']
  }

  protected override async clusterSettingsSchema(cap: string): Promise<ConfigUISchema | null> {
    if (cap !== 'geocoder') return null
    return this.schema({
      sections: [
        {
          id: 'geocoder',
          title: 'Address search',
          titleKey: 'server:globalSettings.s_geocoder.title',
          description:
            'The hub asks this service for the address of a position and for the position of an address. No viewer or phone ever contacts it.',
          descriptionKey: 'server:globalSettings.s_geocoder.description',
          fields: [
            {
              key: 'url',
              type: 'text' as const,
              label: 'Address search URL',
              labelKey: 'server:globalSettings.s_geocoder.url.label',
              description:
                'A Nominatim-compatible search address (ending in /search). Defaults to the public OpenStreetMap Nominatim. The hub sends this service, without being asked, the position of every place where a phone, tablet or watch of any user has stayed for at least five minutes, to save its address; it also sends each address you search for. Clear the field to turn address lookups off: nothing is sent.',
              descriptionKey: 'server:globalSettings.s_geocoder.url.description',
              default: DEFAULT_GEOCODER_URL,
            },
          ],
        },
      ],
    })
  }

  protected async onInitialize(): Promise<AddonInitResult> {
    const { records, logger } = this.ctx
    if (records === undefined) throw new Error('geocoder needs ctx.records on the hub')
    await records.declare(geocoderRecordKinds)
    const settings = this.clusterSettings('geocoder', GeocoderSettingsSchema)
    const provider = createGeocoderService({
      readServiceUrl: async () => {
        const { url } = await settings.get()
        // An absent value is the default; a stored blank is the operator saying "off".
        return typeof url === 'string' ? url.trim() : DEFAULT_GEOCODER_URL
      },
      lookups: records.kind(geocoderRecordKinds.lookups),
      queue: new SpacedQueue({
        minSpacingMs: GEOCODER_MIN_SPACING_MS,
        maxPending: GEOCODER_MAX_PENDING,
        now: () => Date.now(),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      }),
      fetchFn: fetch,
      now: () => Date.now(),
      logger: logger.child('geocoder'),
    })
    logger.info('geocoder started')
    return { providers: [{ capability: geocoderCapability, provider }] }
  }
}

export default GeocoderAddon
