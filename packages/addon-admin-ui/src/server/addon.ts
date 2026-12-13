import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  AddonPageInfo,
  IAdminUiProvider,
  IAppSourceProvider,
  ProviderRegistration,
} from '@dominevo/types'
import { BaseAddon, adminUiCapability, appSourceCapability } from '@dominevo/types'
import { buildAdminApp } from './admin-app'
import { buildAdminNativeApp } from './admin-native-app'
import { readPluginVersion } from './plugin-version'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function resolveAdminUiDistDir(): string {
  return path.resolve(__dirname, '..')
}

/** The package root (`dist/server/..`): the `rn-plugin` asset paths are relative to it. */
function resolvePackageDir(): string {
  return path.resolve(__dirname, '../..')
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
      listApps: async () => [
        buildAdminApp(await this.readAddonPages()),
        ...buildAdminNativeApp(readPluginVersion(resolvePackageDir())),
      ],
    }
    return [
      { capability: adminUiCapability, provider },
      { capability: appSourceCapability, provider: appSource },
    ]
  }
}

export default AdminUIAddon
