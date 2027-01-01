/**
 * Hub-side singleton provider for the `addon-settings` capability.
 *
 * Resolves `addonId` and delegates the settings call. In-process hub builtins
 * are called directly; every FORKED addon (hub-local child over UDS, or remote
 * agent over Moleculer) routes through the shared {@link AddonCallGateway} —
 * the SAME centralised router routes/custom-actions use. Settings used to live
 * on its own Moleculer-only path here, which is why forked hub-local addons'
 * panels went empty after the UDS migration; that path is gone.
 */
import { z } from 'zod'
import { isHomeSettingsScope, SCOPED_SETTINGS_SCOPES } from '@dominevo/types'
import type {
  HomeSettingsScope,
  IDominevoAddon,
  ConfigUISchema,
  ConfigUISchemaWithValues,
  IScopedLogger,
  ScopedSettingsScope,
} from '@dominevo/types'
import type { IAddonSettingsProvider } from '@dominevo/types'
import type { AddonSettingsMethod, UserPreferencesInternal } from '@dominevo/server/system'
import type { AddonCallGateway } from './addon-call-gateway.js'
import { createAppSettingsDoor, type AppOwners } from './app-settings.js'
import { buildSettingsIndex, isSettingsForm } from './settings-index.js'

// ── Dependency interfaces ────────────────────────────────────────────

/** Resolve an addon by id. Returns null if not loaded on this node. */
type AddonLookup = (addonId: string) => IDominevoAddon | null

// ── Input types (match the cap definition's z.infer) ─────────────────

interface AddonIdInput {
  readonly addonId: string
  readonly nodeId?: string
  readonly overlay?: Record<string, unknown>
  readonly cap?: string
}

/** One scope of one capability, as the hub asks the addon for its form: every scope has one. */
interface ScopedFormTarget {
  readonly addonId: string
  readonly cap: string
  readonly scope: ScopedSettingsScope
  readonly nodeId?: string
}

/** A home value call: the `person` scope is not one of them. */
interface ScopedGetInput extends ScopedFormTarget {
  readonly scope: HomeSettingsScope
}

interface ScopedPatchInput extends ScopedGetInput {
  readonly patch: Record<string, unknown>
}

const ScopedValuesAnswer = z.record(z.string(), z.unknown())

const ScopedDeclarationsAnswer = z.array(
  z.object({
    cap: z.string(),
    scope: z.enum(SCOPED_SETTINGS_SCOPES),
    sectionIds: z.array(z.string()),
  }),
)

interface AddonNodeInput {
  readonly addonId: string
  readonly nodeId?: string
}

interface DeviceGetInput {
  readonly addonId: string
  readonly deviceId: number
  readonly nodeId?: string
}

interface DeviceUpdateInput {
  readonly addonId: string
  readonly deviceId: number
  readonly nodeId?: string
  readonly patch: Record<string, unknown>
}

interface UnsetKeysInput {
  readonly addonId: string
  readonly nodeId?: string
  readonly keys: readonly string[]
}

const DeclaredKeysAnswer = z.object({
  keys: z.array(z.string()),
  complete: z.boolean().optional(),
})
const UnsetKeysAnswer = z.object({
  removed: z.array(z.string()),
  refused: z.array(z.object({ key: z.string(), reason: z.string() })),
  secretsCleared: z.number(),
})

interface SettingsUpdateResult {
  readonly success: true
}

// ── Reshape helper ───────────────────────────────────────────────────

/**
 * Deep-copy a `ConfigUISchemaWithValues` into mutable-array shape for
 * Zod output. The domain type uses `readonly` arrays; Zod's inferred
 * output uses mutable arrays. Structurally identical at runtime.
 */
interface ReshapedSchema {
  tabs?: Array<{ id: string; label: string; icon: string; order?: number }>
  sections: Array<{
    id: string
    title: string
    description?: string
    style?: 'card' | 'accordion'
    defaultCollapsed?: boolean
    columns?: 1 | 2 | 3 | 4
    tab?: string
    order?: number
    app?: string
    fields: unknown[]
  }>
}

function reshapeForOutput(schema: ConfigUISchema | ConfigUISchemaWithValues): ReshapedSchema {
  return {
    tabs: schema.tabs
      ? schema.tabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon, order: t.order }))
      : undefined,
    sections: schema.sections.map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      style: s.style,
      defaultCollapsed: s.defaultCollapsed,
      columns: s.columns,
      tab: s.tab,
      order: s.order,
      ...(s.app !== undefined ? { app: s.app } : {}),
      fields: [...s.fields],
    })),
  }
}

/**
 * True for Moleculer's `ServiceNotFoundError` — raised when a
 * `<addonId>.settings.*` action is called before the owning forked
 * addon has registered its service (still booting, or wedged in
 * `onInitialize`). Matched by `name` so we don't depend on Moleculer's
 * error class being importable here.
 */
function isServiceNotFoundError(err: unknown): boolean {
  return err instanceof Error && err.name === 'ServiceNotFoundError'
}

// ── Provider factory ─────────────────────────────────────────────────

interface AddonSettingsProviderDeps {
  /** Look up a loaded IN-PROCESS addon by id (the `@dominevo/server/system` builtins). */
  readonly getAddon: AddonLookup
  /** Shared router for forked addon-level calls (hub-local-child / remote). */
  readonly gateway: AddonCallGateway
  /** Ids of every addon the hub loaded (in-process or forked) - what the settings index walks. */
  readonly listAddonIds: () => readonly string[]
  /** The system-config bootstrap form; throws when it cannot be read. */
  readonly readBootstrapForm: () => Promise<ConfigUISchemaWithValues>
  /** The addons that declare an app (`app-source`), and the sources that could not say. */
  readonly appOwners: (appId: string) => Promise<AppOwners>
  /** The store of the people's own values (`local-auth`), or `null` while it is not registered. */
  readonly preferences: () => UserPreferencesInternal | null
  /** Where a failed settings-index source is reported. */
  readonly logger: IScopedLogger
}

function createAddonSettingsProvider(deps: AddonSettingsProviderDeps): IAddonSettingsProvider {
  const { getAddon, gateway, listAddonIds, readBootstrapForm, logger } = deps

  // Forked READ — route through the shared gateway (UDS hub-local-child OR
  // Moleculer remote agent). Degrades to null when the forked addon can't
  // answer yet (mid-boot / missing service) so the panel shows its empty state
  // instead of bubbling a 500.
  async function forkedGet(
    addonId: string,
    method: AddonSettingsMethod,
    args: Record<string, unknown>,
    nodeId?: string,
  ): Promise<ReshapedSchema | null> {
    try {
      const result = await gateway.callForked(addonId, { target: 'settings', method, args }, nodeId)
      return result ? reshapeForOutput(result as ConfigUISchemaWithValues) : null
    } catch (err) {
      if (isServiceNotFoundError(err)) return null
      throw err
    }
  }

  // Forked UPDATE — route through the shared gateway; returns the ack.
  async function forkedUpdate(
    addonId: string,
    method: AddonSettingsMethod,
    args: Record<string, unknown>,
    nodeId?: string,
  ): Promise<SettingsUpdateResult> {
    await gateway.callForked(addonId, { target: 'settings', method, args }, nodeId)
    return { success: true as const }
  }

  // The hydrated schema as served, texts and keys intact (`getScopedSettings` reshapes it for
  // the wire; the settings index needs the `*Key` references too).
  async function readScoped(input: ScopedFormTarget): Promise<ConfigUISchemaWithValues | null> {
    if (gateway.isInProcess(input.addonId, input.nodeId)) {
      const addon = getAddon(input.addonId)
      if (!addon || typeof addon.getScopedSettings !== 'function') return null
      return (await addon.getScopedSettings(input.scope, input.cap, input.nodeId)) ?? null
    }
    try {
      const result = await gateway.callForked(
        input.addonId,
        {
          target: 'settings',
          method: 'getScopedSettings',
          args: {
            scope: input.scope,
            cap: input.cap,
            ...(input.nodeId ? { nodeId: input.nodeId } : {}),
          },
        },
        input.nodeId,
      )
      return isSettingsForm(result) ? result : null
    } catch (err) {
      if (isServiceNotFoundError(err)) return null
      throw err
    }
  }

  // ── Provider implementation ──────────────────────────────────────

  const appSettings = createAppSettingsDoor({
    appOwners: deps.appOwners,
    listScoped: (addonId) => provider.listScopedSettings({ addonId }),
    getScoped: (addonId, cap, scope) => readScoped({ addonId, cap, scope }),
    preferences: deps.preferences,
    logger,
  })

  const provider: IAddonSettingsProvider = {
    async getScopedSettings(input: ScopedGetInput) {
      const raw = await readScoped(input)
      return raw ? reshapeForOutput(raw) : null
    },

    async listSettingsIndex() {
      return buildSettingsIndex(
        {
          readBootstrapForm,
          listAddonIds,
          // A person's own settings are drawn in the addon's app, never on an admin page.
          listScoped: async (addonId) =>
            (await provider.listScopedSettings({ addonId }))?.filter((entry) =>
              isHomeSettingsScope(entry.scope),
            ) ?? null,
          getScoped: (addonId, cap, scope) => readScoped({ addonId, cap, scope }),
        },
        logger,
      )
    },

    getAppSettings: (input) => appSettings.getAppSettings(input),
    updatePersonSettings: (input) => appSettings.updatePersonSettings(input),

    async listScopedSettings(input: AddonNodeInput) {
      try {
        if (gateway.isInProcess(input.addonId, input.nodeId)) {
          const addon = getAddon(input.addonId)
          if (!addon || typeof addon.listScopedSettings !== 'function') return null
          const declared = await addon.listScopedSettings()
          return declared.map((entry) => ({ ...entry, sectionIds: [...entry.sectionIds] }))
        }
        const raw = await gateway.callForked(
          input.addonId,
          { target: 'settings', method: 'listScopedSettings', args: {} },
          input.nodeId,
        )
        const parsed = ScopedDeclarationsAnswer.safeParse(raw)
        return parsed.success ? parsed.data : null
      } catch (err) {
        if (isServiceNotFoundError(err)) return null
        throw err
      }
    },

    async updateScopedSettings(input: ScopedPatchInput) {
      if (gateway.isInProcess(input.addonId, input.nodeId)) {
        const addon = getAddon(input.addonId)
        if (!addon || typeof addon.updateScopedSettings !== 'function') {
          throw new Error(`Addon "${input.addonId}" does not implement updateScopedSettings`)
        }
        await addon.updateScopedSettings(input.scope, input.cap, input.patch, input.nodeId)
        return { success: true as const }
      }
      return forkedUpdate(
        input.addonId,
        'updateScopedSettings',
        {
          scope: input.scope,
          cap: input.cap,
          patch: input.patch,
          ...(input.nodeId ? { nodeId: input.nodeId } : {}),
        },
        input.nodeId,
      )
    },

    async readScopedValues(input: ScopedGetInput) {
      try {
        if (gateway.isInProcess(input.addonId, input.nodeId)) {
          const addon = getAddon(input.addonId)
          if (!addon || typeof addon.readScopedValues !== 'function') return null
          return (await addon.readScopedValues(input.scope, input.cap, input.nodeId)) ?? null
        }
        const raw = await gateway.callForked(
          input.addonId,
          {
            target: 'settings',
            method: 'readScopedValues',
            args: {
              scope: input.scope,
              cap: input.cap,
              ...(input.nodeId ? { nodeId: input.nodeId } : {}),
            },
          },
          input.nodeId,
        )
        const parsed = ScopedValuesAnswer.safeParse(raw)
        return parsed.success ? parsed.data : null
      } catch (err) {
        if (isServiceNotFoundError(err)) return null
        throw err
      }
    },

    async getDeclaredSettingsKeys(input: AddonIdInput) {
      try {
        if (gateway.isInProcess(input.addonId, input.nodeId)) {
          const addon = getAddon(input.addonId)
          if (!addon || typeof addon.getDeclaredSettingsKeys !== 'function') return null
          const answer = await addon.getDeclaredSettingsKeys()
          return { keys: [...answer.keys], complete: answer.complete === true }
        }
        const raw = await gateway.callForked(
          input.addonId,
          { target: 'settings', method: 'getDeclaredSettingsKeys', args: {} },
          input.nodeId,
        )
        const parsed = DeclaredKeysAnswer.safeParse(raw)
        return parsed.success ? parsed.data : null
      } catch (err) {
        // An addon that does not answer is `unknown` to the audit, never stale.
        if (isServiceNotFoundError(err)) return null
        throw err
      }
    },

    async unsetStoredSettingsKeys(input: UnsetKeysInput) {
      if (gateway.isInProcess(input.addonId, input.nodeId)) {
        const addon = getAddon(input.addonId)
        if (!addon || typeof addon.unsetStoredSettingsKeys !== 'function') {
          throw new Error(`Addon "${input.addonId}" does not implement unsetStoredSettingsKeys`)
        }
        const outcome = await addon.unsetStoredSettingsKeys(input.keys)
        return {
          removed: [...outcome.removed],
          refused: outcome.refused.map((r) => ({ key: r.key, reason: r.reason })),
          secretsCleared: outcome.secretsCleared,
        }
      }
      const raw = await gateway.callForked(
        input.addonId,
        { target: 'settings', method: 'unsetStoredSettingsKeys', args: { keys: input.keys } },
        input.nodeId,
      )
      return UnsetKeysAnswer.parse(raw)
    },

    async getDeviceSettings(input: DeviceGetInput) {
      if (gateway.isInProcess(input.addonId, input.nodeId)) {
        const addon = getAddon(input.addonId)
        if (!addon || typeof addon.getDeviceSettings !== 'function') return null
        const result = await addon.getDeviceSettings(input.deviceId)
        return result ? reshapeForOutput(result) : null
      }
      return forkedGet(
        input.addonId,
        'getDeviceSettings',
        { deviceId: input.deviceId },
        input.nodeId,
      )
    },

    async updateDeviceSettings(input: DeviceUpdateInput) {
      if (gateway.isInProcess(input.addonId, input.nodeId)) {
        const addon = getAddon(input.addonId)
        if (!addon || typeof addon.updateDeviceSettings !== 'function') {
          throw new Error(`Addon "${input.addonId}" does not implement updateDeviceSettings`)
        }
        await addon.updateDeviceSettings(input.deviceId, input.patch)
        return { success: true as const }
      }
      return forkedUpdate(
        input.addonId,
        'updateDeviceSettings',
        { deviceId: input.deviceId, patch: input.patch },
        input.nodeId,
      )
    },
  }
  return provider
}

export { createAddonSettingsProvider }
export type { AddonSettingsProviderDeps }
