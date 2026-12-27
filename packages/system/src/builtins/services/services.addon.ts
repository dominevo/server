/**
 * Services: hub-local builtin that owns the singleton `services`, the one door to what every
 * addon offers through `service-source` (planning#1662, D1286).
 */
import {
  BaseAddon,
  servicesCapability,
  type IServiceSourceProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { installedHoldersOf } from '../shared/all-notification-targets.js'
import { AddonRoster } from './addon-roster.js'
import { createServicesDoor } from './services-door.js'
import { SERVICE_SOURCE_CAP, serviceSourcesOf } from './service-sources.js'

export class ServicesAddon extends BaseAddon {
  readonly id = 'services'

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const { api, logger } = this.ctx
    const roster = new AddonRoster(() => installedHoldersOf(api, SERVICE_SOURCE_CAP), logger)
    const provider = createServicesDoor({
      logger,
      sources: () => {
        const running = serviceSourcesOf(
          this.capabilities?.getCollectionEntries<IServiceSourceProvider>(SERVICE_SOURCE_CAP) ?? [],
        )
        return { running, installed: roster.installed(running.map(({ addonId }) => addonId)) }
      },
    })
    return [{ capability: servicesCapability, provider }]
  }
}

export default ServicesAddon
