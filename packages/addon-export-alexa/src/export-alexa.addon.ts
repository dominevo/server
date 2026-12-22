/**
 * Alexa Smart Home Skill export addon — hub-side.
 *
 * Architecture:
 *   Alexa Cloud --> user-owned AWS Lambda --> HTTPS --> this addon
 *                                                       (hub Fastify)
 *
 * One addon serves several skills (planning#422). Each skill is an integration instance (a
 * `skills` record) with its own account links, exposure and hidden state, run by one
 * {@link SkillRuntime}. This file is the shell they share: the instances provider, the
 * `device-export` provider, the routes, the OAuth client, the snapshot store and the access gate.
 * The skill `export-alexa` (an upgraded hub's first) keeps the legacy ledger keys it had before; the
 * un-segmented URLs answer the DEFAULT skill (`resolveDefaultSkill`), which is `export-alexa` when it
 * runs and otherwise the only (or only public) running one (planning#1469).
 *
 * Capabilities registered:
 *   - `device-export` (collection)      — operator picks which devices to
 *     surface to each skill. The exposed list drives its Discovery response.
 *   - `addon-routes` (collection)       — mounts the directive endpoints
 *     under the hub's `/addon/export-alexa/*` catch-all.
 *   - `oauth-integration` (collection)  — declares this addon as a
 *     linkable OAuth client of the hub's core `/oauth2/*` server.
 *   - `integration-instances`           — the skills themselves.
 *
 * Persistence:
 *   The skill, its account links, what it exposes and its hidden state are records
 *   (`skills`, `skill-links`, `skill-exports`, `skill-state`), one row per instance id. What is
 *   left on `this.config` is shared by every skill (the snapshot signing key) or retired.
 */
import { randomUUID } from 'node:crypto'
import {
  type AddonInitResult,
  addonRoutesCapability,
  armRemovalReconcile,
  BaseAddon,
  buildAddonRouteProvider,
  type ConfigSectionWithValues,
  type ConfigUISchema,
  type ConfigUISchemaWithValues,
  createExportRemovalHook,
  defineAddonMigrations,
  deviceExportCapability,
  deviceRemovalHookCapability,
  type ExportExposure,
  ExportInstanceUnknownError,
  type ExportRemovalHook,
  exposedNameStoreOf,
  type IAddonRouteProvider,
  type IDeviceExportProvider,
  type IOauthIntegrationProvider,
  integrationInstancesCapability,
  isInstanceOn,
  isSecretMarker,
  oauthIntegrationCapability,
  pruneExposedNames,
  RecordIntegrationInstances,
  type RecordKindHandle,
  RevConflictError,
} from '@dominevo/types'
import { z } from 'zod'
import type { AlexaAccessGate } from './access/access-gate.js'
import { createHubAccessGate } from './access/hub-access-source.js'
import { type AlexaSettings, DEFAULT_CONFIG } from './alexa-settings.js'
import { type ExportAlexaActions, exportAlexaActions } from './custom-actions.js'
import { createDeviceExportReads } from './device-export-reads.js'
import { releaseAlexaEgress } from './egress/alexa-rtc-egress.js'
import {
  EGRESS_REAP_INTERVAL_MS,
  logReaped,
  reapDeadEgressHandles,
} from './egress/egress-handle-reaper.js'
import { ALEXA_NAME_RULE } from './endpoints/alexa-name.js'
import { forgetEgressHandle, heldEgressHandles } from './handlers/rtc-session.js'
import { buildRoutes } from './http-server.js'
import { generateIngressToken } from './ingress-token.js'
import {
  type DefaultSkillCandidate,
  pickSkillOutcome,
  resolveDefaultSkill,
  type SkillLookup,
} from './instance-routing.js'
import { ADDON_MIGRATIONS, type AlexaCataloguePorts } from './migrations/index.js'
import { type AlexaLinkableInstance, buildAlexaOauthIntegration } from './oauth-integration.js'
import {
  createKnownOriginsReader,
  createPublicEndpointReader,
  type KnownOriginsReader,
  type PublicEndpointReader,
} from './public-endpoint.js'
import { buildAlexaInstanceSections } from './settings-schema.js'
import { deleteSkillRows } from './skill-cleanup.js'
import {
  ALEXA_INSTANCE_ID,
  ALEXA_SKILL_DEFAULT_BODY,
  type AlexaSkillBody,
  alexaSkillExportsKind,
  alexaSkillLinksKind,
  alexaSkillStateKind,
  alexaSkillsKind,
  LinkedAccountSchema,
  LwaTokenEntrySchema,
  type SkillExportsBody,
} from './skill-records.js'
import {
  type LegacyLedgerPort,
  SkillRuntime,
  type SkillRuntimeHost,
  type UnlinkAlexaResult,
} from './skill-runtime.js'
import { SnapshotStore } from './snapshots/snapshot-store.js'
import { movedStoredDevice, rewriteStoredExposure, withoutStoredDevice } from './stored-exposure.js'
import { SUPPORTED_KINDS } from './supported-kinds.js'

export type {
  AlexaRegion,
  AlexaSettings,
  SkillMode,
} from './alexa-settings.js'
export { effectiveAlexaSettings } from './alexa-settings.js'
export type { UnlinkAlexaResult }

const VerifiedTokenSchema = z.object({ userId: z.string() }).nullable()

/** Whether a stored token entry still carries a keychain marker instead of a resolved credential. */
function hasUnresolvedCredential(entry: unknown): boolean {
  if (typeof entry !== 'object' || entry === null) return false
  return (
    ('accessToken' in entry && isSecretMarker(entry.accessToken)) ||
    ('refreshToken' in entry && isSecretMarker(entry.refreshToken)) ||
    ('brokerCredential' in entry && isSecretMarker(entry.brokerCredential))
  )
}

const EXPORT_ALEXA_ADDON_ID = 'export-alexa'

export class ExportAlexaAddon extends BaseAddon<AlexaSettings> {
  /** Hidden state that is a credential — kept in the keychain, never the blob (D787). */
  protected override readonly secretStatePaths = [
    // Declared only so the migration resolves a legacy marker; the live token is the `skill-state` record's.
    'ingressToken',
    'snapshotSigningKey',
    'tokens[userId].accessToken',
    'tokens[userId].refreshToken',
    'tokens[userId].brokerCredential',
  ]

  /** The hidden HMAC key of snapshot URLs (store key `snapshotSigningKey`, a keychain secret). */
  private readonly snapshotSigningKeyState = this.state('snapshotSigningKey', z.string(), '')
  /** The legacy ledger keys, until the migrations have moved them to the `skill-links` record. */
  private readonly legacyLinkedAccounts = this.state(
    'linkedAccounts',
    z.array(LinkedAccountSchema),
    [],
  )
  private readonly legacyTokens = this.state('tokens', z.array(LwaTokenEntrySchema), [])

  private readonly snapshotStore = new SnapshotStore(() => this.config.snapshotSigningKey)
  private readonly publicEndpoint: PublicEndpointReader = createPublicEndpointReader(() =>
    this.ctx.api.localNetwork.getAddresses.query(),
  )
  private readonly knownOrigins: KnownOriginsReader = createKnownOriginsReader(() =>
    this.ctx.api.localNetwork.getAddresses.query(),
  )
  private accessGateRef: AlexaAccessGate | null = null
  private instances: RecordIntegrationInstances<AlexaSkillBody> | null = null
  /** The running skills, by instance id (disabled ones are absent). */
  private readonly runtimes = new Map<string, SkillRuntime>()
  private handles: SkillRuntimeHost['handles'] | null = null
  /** Whether a skill record with the id `export-alexa` exists (enabled or not); a fresh hub has none. */
  private legacySkillConfigured = false

  constructor() {
    super({ ...DEFAULT_CONFIG })
  }

  private requireInstances(): RecordIntegrationInstances<AlexaSkillBody> {
    if (this.instances === null) throw new Error('export-alexa: instances are not initialised')
    return this.instances
  }

  private requireHandles(): SkillRuntimeHost['handles'] {
    if (this.handles === null) throw new Error('export-alexa: records are not declared yet')
    return this.handles
  }

  private requireGate(): AlexaAccessGate {
    if (this.accessGateRef === null) throw new Error('export-alexa: access gate not initialized')
    return this.accessGateRef
  }

  /** The runtime of a skill, or a typed refusal naming it: a device-export call never guesses one. */
  private runtimeOf(instanceId: string): SkillRuntime {
    // No default: a hub that minted its skill id has no `export-alexa`, and a write or an
    // action never guesses a skill. A read without an id aggregates (`device-export-reads.ts`).
    const runtime = this.runtimes.get(instanceId)
    if (runtime === undefined)
      throw new ExportInstanceUnknownError(EXPORT_ALEXA_ADDON_ID, instanceId)
    return runtime
  }

  /** The default skill first, then the rest in id order: the section that draws the shared fields. */
  private orderedRuntimes(): readonly SkillRuntime[] {
    return [...this.runtimes.values()].sort((a, b) => {
      const aDefault = a.isDefaultSkill()
      if (aDefault !== b.isDefaultSkill()) return aDefault ? -1 : 1
      return a.instanceId.localeCompare(b.instanceId)
    })
  }

  private host(): SkillRuntimeHost {
    return {
      ctx: this.ctx,
      publicEndpoint: this.publicEndpoint,
      snapshotStore: this.snapshotStore,
      accessGate: this.requireGate(),
      settings: () => this.config,
      handles: this.requireHandles(),
      isDefaultSkill: (instanceId) => this.isDefaultSkill(instanceId),
      legacyLedger: (instanceId): LegacyLedgerPort | null =>
        instanceId === ALEXA_INSTANCE_ID ? this.legacyLedgerPort() : null,
      linkedUserIdsElsewhere: async (instanceId) => {
        const users = new Set<string>()
        for (const [id, runtime] of this.runtimes) {
          if (id === instanceId) continue
          for (const account of runtime.ledgers().linkedAccounts) users.add(account.userId)
        }
        // A skill that is switched off still has links: its Lambda comes back with the same users.
        const rows = await this.requireHandles().links.query({ limit: 1000 })
        for (const row of rows.records) {
          if (row.id === instanceId) continue
          for (const account of row.data.linkedAccounts) users.add(account.userId)
        }
        return users
      },
    }
  }

  /** The legacy ledger keys of the addon store, read from `config` and written through `state()`. */
  protected legacyLedgerPort(): LegacyLedgerPort {
    return {
      read: () => ({
        linkedAccounts: this.config.linkedAccounts,
        tokens: this.config.tokens,
      }),
      write: async (patch) => {
        if (patch.linkedAccounts !== undefined) {
          await this.legacyLinkedAccounts.set([...patch.linkedAccounts])
        }
        if (patch.tokens !== undefined) await this.legacyTokens.set([...patch.tokens])
        // The ledger is read back from `this.config`: refresh it from the store.
        await this.resolveConfig()
      },
    }
  }

  /** The snapshot URL signing key (R2): generated once, hidden, rotated by nothing. */
  protected async ensureSnapshotSigningKey(): Promise<void> {
    if (this.config.snapshotSigningKey) return
    await this.snapshotSigningKeyState.set(generateIngressToken())
    await this.resolveConfig()
  }

  protected async onInitialize(): Promise<AddonInitResult<ExportAlexaActions>> {
    // The retired `publicHubUrl` setting is deleted through the migration engine.
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('export-alexa needs ctx.records — check execution.placement (hub-only)')
    }
    await records.declare({
      skills: alexaSkillsKind,
      'skill-links': alexaSkillLinksKind,
      'skill-exports': alexaSkillExportsKind,
      'skill-state': alexaSkillStateKind,
    })
    this.handles = {
      skills: records.kind(alexaSkillsKind),
      links: records.kind(alexaSkillLinksKind),
      exports: records.kind(alexaSkillExportsKind),
      state: records.kind(alexaSkillStateKind),
    }
    this.instances = new RecordIntegrationInstances(records, alexaSkillsKind, {
      description: {
        role: 'services',
        instanceMode: 'multiple',
        kind: 'skills',
        canTest: false,
        kinds: [
          {
            id: 'skills',
            label: 'Alexa skill',
            functionCap: 'device-export',
            role: 'services',
          },
        ],
      },
      formSchema: (id) => this.skillForm(id),
      // A new skill starts with the ingress token enforced, so it applies once the skill is custom;
      // a public skill never enforces it (`effectiveAlexaSettings`).
      initialBody: (name): AlexaSkillBody => ({
        ...ALEXA_SKILL_DEFAULT_BODY,
        enforceIngressToken: true,
        name,
      }),
      mintId: () => `alexa-skill-${randomUUID().slice(0, 8)}`,
      health: (_body, id) => {
        if (!isInstanceOn(id)) return { status: { state: 'off', label: 'Off' } }
        const runtime = this.runtimes.get(id)
        if (runtime === undefined) return { status: { state: 'unknown' } }
        const linked = runtime.ledgers().linkedAccounts.length
        return linked > 0
          ? { status: { state: 'ok', label: `${linked} linked account(s)` } }
          : { status: { state: 'unknown', label: 'Not linked yet' } }
      },
      configured: () => true,
      onChanged: (id, change) => this.enqueue(() => this.onInstanceChanged(id, change)),
    })
    await this.runMigrations(defineAddonMigrations(ADDON_MIGRATIONS, this.migrationPorts()))

    // The snapshot URL signing key (R2). Generated once, hidden, rotated by
    // nothing: a minted URL lives ten minutes. Shared by every skill.
    await this.ensureSnapshotSigningKey()

    // D753: the hub never holds the skill's LWA client secret. A custom-skill
    // hub configured before D753 may still have one stored — remove it.
    if (this.config.lwaClientSecret) {
      await this.clearSecrets(['lwaClientSecret'])
      this.ctx.logger.warn(
        'export-alexa: removed a stored LWA client secret — the hub no longer uses one; your skill Lambda holds it (D753)',
      )
    }

    this.accessGateRef = createHubAccessGate(this.ctx)

    // A failed read of a skill's exposure record stops its start (and the boot): serving an
    // empty membership would delete every device from Alexa on the next reconcile.
    for (const row of await this.requireInstances().listResolved()) {
      if (row.id === EXPORT_ALEXA_ADDON_ID) this.legacySkillConfigured = true
      if (!row.enabled) continue
      await this.startRuntime(row.id)
    }

    const ownInstance = (instanceId: string): SkillRuntime => this.runtimeOf(instanceId)
    const reads = createDeviceExportReads(
      EXPORT_ALEXA_ADDON_ID,
      () => this.orderedRuntimes().map((r) => r.asReadableSkill()),
      SUPPORTED_KINDS,
    )
    const deviceExportProvider: IDeviceExportProvider = {
      ...reads,
      listInstances: async () => {
        const rows = await this.requireInstances().listResolved()
        return rows.map((row) => ({
          instanceId: row.id,
          name: row.body.name,
          enabled: row.enabled,
          kind: 'alexa-skill',
          nameRule: ALEXA_NAME_RULE,
        }))
      },
      exposeDevice: async ({ instanceId, deviceId, exposedName }) => {
        const runtime = ownInstance(instanceId)
        // The name first: the expose then discovers the device under it.
        if (exposedName !== undefined) await runtime.setExposedName(deviceId, exposedName)
        return runtime.exposeDevice(deviceId)
      },
      setExposedName: async ({ instanceId, deviceId, name, dryRun }) =>
        ownInstance(instanceId).setExposedName(deviceId, name, dryRun === true),
      unexposeDevice: async ({ instanceId, deviceId }) =>
        ownInstance(instanceId).unexposeDevice(deviceId),
      listSupportedEntityKinds: async () => ['device', 'action'],
      exposeEntity: async ({ instanceId, entity }) => {
        const runtime = ownInstance(instanceId)
        if (entity.kind === 'device') return runtime.exposeDevice(entity.deviceId)
        if (entity.kind === 'action') return runtime.scenes.expose(entity.actionId)
        throw new Error('export-alexa: a notification target cannot be exported to Alexa')
      },
      unexposeEntity: async ({ instanceId, entity }) => {
        const runtime = ownInstance(instanceId)
        if (entity.kind === 'device') return runtime.unexposeDevice(entity.deviceId)
        if (entity.kind === 'action') return runtime.scenes.unexpose(entity.actionId)
        throw new Error('export-alexa: a notification target cannot be exported to Alexa')
      },
      getDeviceSettingsContribution: (input) =>
        // `device-export` types deviceId as a string; our exposed entries key
        // on numbers — coerce so `findEntry`'s strict === matches (otherwise an
        // exposed camera renders as "off" in device-details).
        this.buildDeviceSettingsContribution(Number(input.deviceId)),
      getDeviceLiveContribution: async () => null,
      applyDeviceSettingsPatch: (input) =>
        this.applyDeviceSettingsPatch(Number(input.deviceId), input.patch),
    }

    const routes = buildRoutes({
      ctx: this.ctx,
      logger: this.ctx.logger,
      resolveSkill: (lookup) => {
        const outcome = this.pickRuntime(lookup)
        return outcome.kind === 'picked' ? (outcome.skill.runtime?.routed() ?? null) : null
      },
      noSkillReason: (lookup) => {
        const outcome = this.pickRuntime(lookup)
        return outcome.kind === 'none' ? outcome.reason : undefined
      },
      publicEndpoint: this.publicEndpoint,
      knownOrigins: this.knownOrigins,
      snapshotRoute: {
        store: this.snapshotStore,
        // Snapshots are served while ANY skill has them on; the signed URL is the same for all.
        enabled: () => [...this.runtimes.values()].some((r) => r.effectiveSettings().snapshots),
        verifyToken: (token) => this.verifyAccountLinkToken(token),
        mayView: async (userId, deviceId) => {
          const gate = this.requireGate()
          const lookup = await gate.principal(userId)
          if (lookup.kind !== 'found') return false
          return (await gate.allows(lookup.principal, deviceId, 'view')) === 'allowed'
        },
        logger: this.ctx.logger,
      },
    })
    const routeProvider: IAddonRouteProvider = buildAddonRouteProvider('export-alexa', routes)

    // The `export-alexa` OAuth client. Static apart from the operator's chosen
    // public origin — see oauth-integration.ts. Read on the authorize path, so
    // it must never sit behind an await, and this addon must not register it
    // behind one either: a provider goes live only when `onInitialize` returns.
    const oauthIntegrationProvider: IOauthIntegrationProvider = {
      getDescriptor: async () => {
        const endpoint = await this.publicEndpoint()
        if (!endpoint.ok) {
          // No origin to bake: the link would carry the hub-global fallback, and the
          // directive route then refuses it by name. Say so at the moment it is issued.
          this.ctx.logger.warn(
            `export-alexa: linking without a routing claim — ${endpoint.reason.code}: ${endpoint.reason.message}`,
          )
        }
        return buildAlexaOauthIntegration(
          endpoint.ok ? endpoint.origin : undefined,
          this.linkableInstances(),
        )
      },
    }

    // Reclaim an egress whose session died without a `SessionDisconnected`.
    // See `egress-handle-reaper.ts` for the twenty minutes of transcoding that
    // absence cost on 2026-09-13. One sweep for the whole addon: handles are not per skill.
    const reaper = setInterval(() => {
      void this.reapDeadEgressHandles()
    }, EGRESS_REAP_INTERVAL_MS)
    reaper.unref?.()
    this.ctx.addDisposer(async () => clearInterval(reaper))

    this.ctx.logger.info('export-alexa: initialized', {
      meta: {
        skills: this.runtimes.size,
        exposedCount: [...this.runtimes.values()].reduce((n, r) => n + r.exposedDevices.length, 0),
      },
    })

    return {
      providers: [
        { capability: deviceExportCapability, provider: deviceExportProvider },
        {
          capability: integrationInstancesCapability,
          provider: this.requireInstances().toProvider(),
        },
        { capability: addonRoutesCapability, provider: routeProvider },
        { capability: deviceRemovalHookCapability, provider: this.removalHook },
        {
          capability: oauthIntegrationCapability,
          provider: oauthIntegrationProvider,
        },
      ],
      customActions: exportAlexaActions,
      actionHandlers: {
        regenerateIngressToken: async (input) =>
          this.runtimeOf(input.instanceId).regenerateIngressToken(),
        revealIngressToken: async (input) => this.runtimeOf(input.instanceId).revealIngressToken(),
        resyncDiscovery: async (input) => this.runtimeOf(input.instanceId).resyncDiscovery(),
        removeAlexaEndpoints: async ({ endpointIds, instanceId }) =>
          this.runtimeOf(instanceId).removeAlexaEndpoints(endpointIds),
        unlinkAlexaAccounts: async (input) =>
          this.runtimeOf(input.instanceId).unlinkAlexaAccounts(),
        rotateBrokerCredential: async (input) =>
          this.runtimeOf(input.instanceId).rotateBrokerCredentials(),
      },
    }
  }

  protected override async onShutdown(): Promise<void> {
    for (const runtime of this.runtimes.values()) await runtime.stop()
    this.runtimes.clear()
  }

  protected override async onConfigChanged(): Promise<void> {
    for (const runtime of this.runtimes.values()) await runtime.applyShapeSwitches()
  }

  // ── Skills ──────────────────────────────────────────────────────

  /** Every configured skill, running or not: a disabled `export-alexa` still counts (D1213). */
  private configuredSkills(): readonly DefaultSkillCandidate[] {
    const running = [...this.runtimes.values()].map((r) => ({
      id: r.instanceId,
      skillMode: r.effectiveSettings().skillMode,
      enabled: true,
    }))
    const legacyOff =
      this.legacySkillConfigured && !this.runtimes.has(EXPORT_ALEXA_ADDON_ID)
        ? [{ id: EXPORT_ALEXA_ADDON_ID, skillMode: 'public' as const, enabled: false }]
        : []
    return [...running, ...legacyOff]
  }

  private pickRuntime(lookup: SkillLookup) {
    return pickSkillOutcome(
      [
        ...[...this.runtimes.values()].map((r) => ({
          id: r.instanceId,
          enabled: true,
          ingressToken: r.ingressToken,
          skillMode: r.effectiveSettings().skillMode,
          runtime: r,
        })),
        ...this.configuredSkills()
          .filter((c) => !c.enabled)
          .map((c) => ({ ...c, ingressToken: '', runtime: null })),
      ],
      lookup,
    )
  }

  /** Whether `instanceId` is the default skill over the skills configured right now (`resolveDefaultSkill`). */
  private isDefaultSkill(instanceId: string): boolean {
    const resolved = resolveDefaultSkill(this.configuredSkills())
    return resolved.kind === 'resolved' && resolved.id === instanceId
  }

  /**
   * The running skills an account may be linked to with `instance=`: every one but `export-alexa`,
   * whose spelling on the wire is "no instance". A skill with a minted id that is also the default
   * stays listed, so a Lambda that names it keeps linking.
   */
  private linkableInstances(): readonly AlexaLinkableInstance[] {
    return [...this.runtimes.values()]
      .filter((r) => r.instanceId !== EXPORT_ALEXA_ADDON_ID)
      .map((r) => ({ id: r.instanceId, displayName: r.skillName }))
  }

  /** Build and start the runtime of one skill. */
  private async startRuntime(instanceId: string): Promise<void> {
    const runtime = new SkillRuntime(instanceId, this.host())
    await runtime.start()
    this.runtimes.set(instanceId, runtime)
  }

  private async stopRuntime(instanceId: string): Promise<void> {
    const runtime = this.runtimes.get(instanceId)
    if (runtime === undefined) return
    this.runtimes.delete(instanceId)
    await runtime.stop()
  }

  /**
   * The `device-removal-hook` provider (D865, planning#1204): a deleted device leaves every
   * running skill's exposure, and a re-point moves it. A disabled skill has no runtime, so its
   * stored exposure is not reached here.
   */
  protected get removalHook(): ExportRemovalHook {
    if (this.removalHookImpl !== null) return this.removalHookImpl
    const hook = createExportRemovalHook({
      owner: 'export-alexa',
      instanceNoun: 'Alexa skill',
      logger: this.ctx.logger,
      names: exposedNameStoreOf(this.ctx.settings, 'export-alexa'),
      exposures: async () => {
        const out: ExportExposure[] = []
        for (const row of await this.requireInstances().listResolved()) {
          const running = this.runtimes.get(row.id)
          // A disabled skill has no runtime: its STORED exposure is read, never taken for empty.
          const devices =
            running?.exposedDevices ??
            (await this.requireHandles().exports.get(row.id))?.data.devices ??
            []
          for (const e of devices) {
            out.push({
              instanceId: row.id,
              instanceName: row.body.name,
              deviceId: e.deviceId,
            })
          }
        }
        return out
      },
      unexpose: async (instanceId, deviceId) => {
        const running = this.runtimes.get(instanceId)
        if (running !== undefined) return running.unexposeDevice(String(deviceId))
        await this.rewriteStoredExposure(instanceId, (devices) =>
          withoutStoredDevice(devices, deviceId),
        )
      },
      move: async (instanceId, from, to) => {
        const running = this.runtimes.get(instanceId)
        const held =
          running?.exposedDevices ??
          (await this.requireHandles().exports.get(instanceId))?.data.devices ??
          []
        const merged = held.some((e) => e.deviceId === to)
        if (running !== undefined) {
          if (!merged) await running.exposeDevice(String(to))
          await running.unexposeDevice(String(from))
          return { merged }
        }
        await this.rewriteStoredExposure(
          instanceId,
          (devices) => movedStoredDevice(devices, from, to).devices,
        )
        return { merged }
      },
    })
    // Behind the skill start / stop: a skill that starts meanwhile would load the old record, and
    // a later write would put the removed device back (a lost update).
    this.removalHookImpl = {
      ...hook,
      onDeviceRemoved: (input) => this.enqueue(() => hook.onDeviceRemoved(input)),
      repointDeviceReferences: (input) => this.enqueue(() => hook.repointDeviceReferences(input)),
    }
    return this.removalHookImpl
  }

  private removalHookImpl: ExportRemovalHook | null = null

  /** One skill enable / disable / removal-hook run at a time, as the HomeKit bridges do. */
  private lifecycle: Promise<void> = Promise.resolve()

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.lifecycle.then(job)
    this.lifecycle = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /** A skill that is not running: change its stored exposure in place (its next start reconciles Alexa). */
  private rewriteStoredExposure(
    instanceId: string,
    change: (devices: SkillExportsBody['devices']) => SkillExportsBody['devices'],
  ): Promise<void> {
    return rewriteStoredExposure(this.requireHandles().exports, instanceId, change)
  }

  /** Catch up on deletions missed while this addon was down (D865) — tombstones only. */
  override async onHubReachable(): Promise<void> {
    await super.onHubReachable()
    this.ctx.addDisposer(
      armRemovalReconcile({
        api: this.ctx.api,
        logger: this.ctx.logger,
        remove: (input) => this.removalHook.onDeviceRemoved(input),
      }),
    )
  }

  /** A skill was created, edited, switched or deleted: bring its runtime in line with the record. */
  private async onInstanceChanged(
    id: string,
    change: 'created' | 'updated' | 'enabled' | 'deleted',
  ): Promise<void> {
    if (id === EXPORT_ALEXA_ADDON_ID) this.legacySkillConfigured = change !== 'deleted'
    if (change === 'deleted') {
      await this.stopRuntime(id)
      await this.deleteSkillRows(id)
      await this.pruneSkillNames(id)
      return
    }
    const row = await this.requireInstances().readResolved(id)
    if (row === null || !row.enabled) {
      await this.stopRuntime(id)
      return
    }
    const running = this.runtimes.get(id)
    if (running === undefined) {
      await this.startRuntime(id)
      return
    }
    await running.refreshRecords()
    await running.applyShapeSwitches()
  }

  /** A deleted skill's device names go too, so a skill that reuses the id inherits none (D1049). */
  private async pruneSkillNames(id: string): Promise<void> {
    const settings = this.ctx.settings
    if (settings === undefined) return
    const pruned = await pruneExposedNames(settings, id)
    if (pruned.length > 0) {
      this.ctx.logger.info('export-alexa: deleted skill names removed', {
        meta: { instanceId: id, devices: pruned.length },
      })
    }
  }

  /** What a deleted skill leaves behind: its links, its exposure and its hidden state. */
  private async deleteSkillRows(id: string): Promise<void> {
    await deleteSkillRows(this.requireHandles(), id)
    this.ctx.logger.info('export-alexa: skill deleted; its links, exposure and state are gone', {
      meta: { instanceId: id },
    })
  }

  /** The instance form: how the skill reaches this hub and what each camera carries. */
  private skillForm(id: string | null): ConfigUISchema {
    return {
      sections: buildAlexaInstanceSections({
        defaults: ALEXA_SKILL_DEFAULT_BODY,
        instanceId: id,
        now: Date.now(),
        ...this.formState(id),
      }),
    }
  }

  /** What the form shows about a running skill (nothing for the create form). */
  private formState(id: string | null): {
    readonly linkedAccounts: AlexaSettings['linkedAccounts']
    readonly tokens: AlexaSettings['tokens']
  } {
    const runtime = id === null ? undefined : this.runtimes.get(id)
    if (runtime === undefined) return { linkedAccounts: [], tokens: [] }
    const { linkedAccounts, tokens } = runtime.ledgers()
    return { linkedAccounts, tokens }
  }

  /** The ports of the settings migrations: the old settings in, the records out. */
  private migrationPorts(): AlexaCataloguePorts {
    const { skills, links, exports: exportsHandle, state: stateHandle } = this.requireHandles()
    const putOnce = async <T extends { readonly name: string }>(
      handle: RecordKindHandle<T>,
      body: T,
    ): Promise<'created' | 'exists'> => {
      if ((await handle.get(ALEXA_INSTANCE_ID)) !== null) return 'exists'
      try {
        await handle.put({ id: ALEXA_INSTANCE_ID, data: body }, { ifRev: 0 })
      } catch (err: unknown) {
        if (err instanceof RevConflictError) return 'exists'
        throw err
      }
      return 'created'
    }
    return {
      readStored: async (): Promise<Readonly<Record<string, unknown>>> => {
        const stored = await this.resolveGlobalStore()
        // A credential that is still a marker was not resolved: abort before anything is written.
        const tokens = stored['tokens']
        if (Array.isArray(tokens) && tokens.some(hasUnresolvedCredential)) {
          throw new Error('the old Amazon push grants could not be resolved')
        }
        return stored
      },
      readRawStored: async (): Promise<Readonly<Record<string, unknown>>> =>
        (await this.ctx.settings?.readAddonStore()) ?? {},
      warn: (message: string) => {
        this.ctx.logger.warn(message, {
          tags: { topic: 'export-alexa', phase: 'migration' },
        })
      },
      putSkill: (body) => putOnce(skills, body),
      putLinks: (body) => putOnce(links, body),
      putExports: (body) => putOnce(exportsHandle, body),
      readExports: async () => (await exportsHandle.get(ALEXA_INSTANCE_ID))?.data ?? null,
      replaceLinks: async (body) => {
        await links.put({ id: ALEXA_INSTANCE_ID, data: body })
      },
      readLinks: async () => (await links.getResolved(ALEXA_INSTANCE_ID))?.data ?? null,
      hasSkill: async () => (await skills.get(ALEXA_INSTANCE_ID)) !== null,
      clearOldTokenSecrets: async () => {
        await this.clearSecrets(['tokens'])
      },
      hasInstanceRecords: async () =>
        (await links.get(ALEXA_INSTANCE_ID)) !== null ||
        (await exportsHandle.get(ALEXA_INSTANCE_ID)) !== null,
      putState: (body) => putOnce(stateHandle, body),
      readState: async () => (await stateHandle.getResolved(ALEXA_INSTANCE_ID))?.data ?? null,
      clearIngressTokenSecret: async () => {
        await this.clearSecrets(['ingressToken'])
      },
      listSkillIds: async () => (await this.requireInstances().listResolved()).map((r) => r.id),
      listDeviceIds: async () => {
        const settings = this.ctx.settings
        if (settings === undefined)
          throw new Error('export-alexa: the settings store is unavailable')
        return settings.listDeviceStoreIds()
      },
      readDeviceField: async (deviceIds, field) => {
        const settings = this.ctx.settings
        if (settings === undefined)
          throw new Error('export-alexa: the settings store is unavailable')
        const found = new Map<number, unknown>()
        for (const [deviceId, blob] of await settings.readDeviceStoreBatch(deviceIds)) {
          if (field in blob) found.set(deviceId, blob[field])
        }
        return found
      },
    }
  }

  // ── Alexa account-link tokens ───────────────────────────────────

  /**
   * Whether `token` is a live account-link token, and for whom: the same credential check
   * `/directive` runs. An unknown or expired token answers null (the snapshot route refuses).
   */
  private async verifyAccountLinkToken(token: string): Promise<{ userId: string } | null> {
    const raw: unknown = await this.ctx.api.userManagement.oauthVerifyAccessToken.query({ token })
    const parsed = VerifiedTokenSchema.safeParse(raw)
    return parsed.success && parsed.data !== null ? { userId: parsed.data.userId } : null
  }

  // ── Egress reaper ───────────────────────────────────────────────

  /**
   * One sweep: ask the broker which held sessions are still alive, and release
   * the transcodes the dead ones are still holding.
   */
  private async reapDeadEgressHandles(): Promise<void> {
    const held = heldEgressHandles()
    if (held.length === 0) return
    const dead = await reapDeadEgressHandles({
      held,
      isAlive: async (handle) => {
        try {
          const state = await this.ctx.api.webrtcSession.getSessionState.query({
            deviceId: handle.deviceId,
            sessionId: handle.sessionId,
          })
          return state.alive
        } catch {
          // A read that failed is NOT a death. Keeping a live session's
          // transcode costs a process; releasing it blacks out a working Echo.
          return null
        }
      },
    })
    for (const handle of dead) {
      logReaped(this.ctx.logger, handle)
      forgetEgressHandle(handle)
      await releaseAlexaEgress({
        api: this.ctx.api,
        deviceId: handle.deviceId,
        pipelineKey: handle.pipelineKey,
        logger: this.ctx.logger,
      }).catch(() => {
        // `releaseAlexaEgress` never throws by contract; the catch is here so a
        // future change to it cannot take the sweep down with it.
      })
    }
  }

  // ── Device-details contribution ─────────────────────────────────
  //
  // The per-device "Alexa Export" panel: one section per running skill, so a device can be
  // exposed to each skill separately. The device's own preferences (Alexa name, detection
  // classes) are drawn once, by the default skill.

  private async buildDeviceSettingsContribution(
    deviceId: number,
  ): Promise<ConfigUISchemaWithValues | null> {
    const runtimes = this.orderedRuntimes()
    const first = runtimes[0]
    if (first === undefined) return null
    const kind = await first.exportKindOf(deviceId)
    if (kind === null) return null
    const sections: ConfigSectionWithValues[] = []
    for (const [index, runtime] of runtimes.entries()) {
      sections.push(
        await runtime.buildDeviceSection(deviceId, kind, {
          title: runtimes.length === 1 ? 'Alexa Export' : `Alexa Export — ${runtime.skillName}`,
          order: 100 + index,
          shared: index === 0,
        }),
      )
    }
    return { sections }
  }

  private async applyDeviceSettingsPatch(
    deviceId: number,
    patch: Record<string, unknown>,
  ): Promise<{ success: true }> {
    const runtimes = this.orderedRuntimes()
    const first = runtimes[0]
    if (first === undefined) return { success: true }
    // The device's own preferences are saved once, before any skill applies its part: an
    // expose in the same patch then builds with them.
    const shared = await first.applySharedPrefs(deviceId, patch)
    for (const runtime of runtimes) await runtime.applyEntryPatch(deviceId, patch, shared)
    return { success: true }
  }
}

export default ExportAlexaAddon
