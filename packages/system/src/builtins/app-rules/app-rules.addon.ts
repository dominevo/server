/**
 * App rules: hub-local builtin that owns the singleton `app-rules`, the one door to the
 * notification rules every addon offers through `notification-source` (planning#1504, D1244).
 */
import {
  BaseAddon,
  appRulesCapability,
  listNotificationTargets,
  type INotificationSourceProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { createAppRulesProvider } from './app-rules-service.js'
import { NOTIFICATION_SOURCE_CAP, ruleSourcesOf, type RuleSource } from './rule-sources.js'

function declaresRules(capabilities: readonly unknown[] | undefined): boolean {
  return (capabilities ?? []).some(
    (entry) =>
      entry === NOTIFICATION_SOURCE_CAP ||
      (typeof entry === 'object' &&
        entry !== null &&
        Reflect.get(entry, 'name') === NOTIFICATION_SOURCE_CAP),
  )
}

export class AppRulesAddon extends BaseAddon {
  readonly id = 'app-rules'

  /** Addons known to offer rules: the fallback while the addon roster cannot be read. */
  private known: readonly string[] = []

  constructor() {
    super({})
  }

  /** The installed addons whose manifest offers rules, running or not. */
  private async declaredSources(): Promise<readonly string[]> {
    try {
      const roster = await this.ctx.api.addons.list.query({})
      return roster
        .filter((item) => declaresRules(item.manifest.capabilities))
        .map((item) => item.manifest.id)
    } catch (error) {
      this.ctx.logger.warn('addon roster unavailable: an addon that is off may not be named', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return this.known
    }
  }

  private async sources(): Promise<readonly RuleSource[]> {
    const registered =
      this.capabilities?.getCollectionEntries<INotificationSourceProvider>(
        NOTIFICATION_SOURCE_CAP,
      ) ?? []
    const sources = ruleSourcesOf(registered, await this.declaredSources())
    this.known = sources.map((source) => source.addonId)
    return sources
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const provider = createAppRulesProvider({
      logger: this.ctx.logger,
      sources: () => this.sources(),
      targets: () => listNotificationTargets(this.ctx.api),
      users: async () =>
        (await this.ctx.api.userManagement.listUsers.query()).map((user) => ({
          id: user.id,
          name: user.displayName ?? user.username,
          isAdmin: user.isAdmin,
        })),
      whoSeesDevice: async (deviceId, userIds) =>
        (await this.ctx.api.auth.usersWhoSeeDevice.query({ deviceId, userIds: [...userIds] }))
          .userIds,
    })
    return [{ capability: appRulesCapability, provider }]
  }
}

export default AppRulesAddon
