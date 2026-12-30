import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  AddonPageInfo,
  IAdminUiProvider,
  IAppSourceProvider,
  ProviderRegistration,
} from '@dominevo/types'
import { BaseAddon, adminUiCapability, appSourceCapability } from '@dominevo/types'
import { buildApps } from './apps'
import { readDashboardsNativeEntry } from './dashboards-native-entry'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function resolveAdminUiDistDir(): string {
  return path.resolve(__dirname, '..')
}

/**
 * AdminUIAddon — serves the Vite-built frontend.
 */
export class AdminUIAddon extends BaseAddon {
  readonly id = 'admin-ui'

  constructor() {
    super({})
  }

  /** Addon pages for the Shell drawer; a failed read leaves the built-in nav intact. */
  private async readAddonPages(): Promise<readonly AddonPageInfo[]> {
    try {
      return await this.ctx.api.addonPages.listPages.query()
    } catch (error: unknown) {
      this.ctx.logger.warn(
        'addon pages unavailable — the Shell nav lists the built-in pages only',
        {
          meta: { error: error instanceof Error ? error.message : String(error) },
        },
      )
      return []
    }
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const provider: IAdminUiProvider = {
      getStaticDir: async () => ({ staticDir: resolveAdminUiDistDir() }),
      getVersion: async () => ({ version: __APP_VERSION__ }),
    }
    const appSource: IAppSourceProvider = {
      listApps: async () =>
        buildApps(
          await this.readAddonPages(),
          // Read each time: a bundle deployed by hand over this package is offered at once.
          readDashboardsNativeEntry(path.join(__dirname, '..', '..')),
        ),
    }
    return [
      { capability: adminUiCapability, provider },
      { capability: appSourceCapability, provider: appSource },
    ]
  }
}

export default AdminUIAddon
