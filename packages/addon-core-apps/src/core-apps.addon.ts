import { fileURLToPath } from 'node:url'
import {
  appSourceCapability,
  BaseAddon,
  errMsg,
  type IAppSourceProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { readAppEntry } from '@dominevo/types/node'
import { buildCoreApps } from './app-source.js'
import { CORE_APPS } from './core-apps.js'

/** The package root (`dist/..`). The build is ESM (`"type": "module"`), where `__dirname` does not exist. */
const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url))

type CoreAppsConfig = Readonly<Record<string, never>>

/**
 * The core apps (planning#1475): bundles and drawer entries only. The calendar and the walkie plane keep
 * their capabilities, data and permissions in the builtins that own them.
 */
export class CoreAppsAddon extends BaseAddon<CoreAppsConfig> {
  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const provider: IAppSourceProvider = {
      listApps: async () =>
        buildCoreApps(
          CORE_APPS,
          ({ id, hostApi }) => readAppEntry(PACKAGE_DIR, `dist/rn-app/${id}`, hostApi),
          (appId, error) =>
            this.ctx.logger.warn('app left out: its build cannot be read', {
              meta: { appId, error: errMsg(error) },
            }),
        ),
    }
    return [{ capability: appSourceCapability, provider }]
  }
}

export default CoreAppsAddon
