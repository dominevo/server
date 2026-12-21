/**
 * Notifiers addon — a system `notification-output` collection provider.
 *
 * It hosts per-kind `NotifierAdapter`s (ntfy, pushover, gotify, telegram,
 * discord, webhook, zentik, whatsapp, email) behind one uniform cap surface.
 * Targets persist via the `settings-store` cap; the canonical notification is
 * degraded per each target's declared capabilities by the pure
 * `prepareNotification` engine in `@dominevo/types`. The catalog is
 * `buildNotifierAdapters` (`adapters/registry.ts`); email uses `sendDirect` →
 * `smtp-provider`.
 */
import { randomUUID } from 'node:crypto'
import {
  type AddonInitResult,
  addonRoutesCapability,
  BaseAddon,
  buildAddonRouteProvider,
  breakGlassAdminFrom,
  buildNotificationTargetInstances,
  instanceSourceOverApi,
  instancesOfCap,
  integrationInstancesCapability,
  notificationOutputCapability,
  publicEndpointReaderFrom,
} from '@dominevo/types'
import { createArtifactSource } from './artifact-source.js'
import { EMAIL_SENDER_CAP, type EmailSmtpClient } from './adapters/email.js'
import { buildNotifierAdapters } from './adapters/registry.js'
import { iconMediaTypeFor, iconRoutes, iconUrlFor } from './icon-routes.js'
import { makeNcTargetHandlers, type NcTargetActions, ncTargetActions } from './nc-target-actions.js'
import { createNotificationOutputRuntime, NOTIFIERS_ADDON_ID } from './provider.js'
import { notifierInstancesSpec } from './notifier-instances.js'
import { notifierDescriptors, notifiersRecordKinds } from './record-kinds.js'
import { sampleRoutes } from './sample-routes.js'
import { TargetStore } from './target-store.js'

/** The notifiers addon has no global settings today — targets are managed via cap CRUD. */
type NotifiersConfig = Record<string, never>

/**
 * The ids of the migrations this addon used to ship (planning#916). Their applied ledger rows stay
 * in the database; declaring the ids keeps the engine from reading those rows as a newer database.
 */
const RETIRED_MIGRATION_IDS: readonly string[] = [
  'notifiers/2026-11-06-targets-config-to-body',
  'notifiers/2026-11-13-email-send-with',
]

export class NotifiersAddon extends BaseAddon<NotifiersConfig> {
  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<AddonInitResult<NcTargetActions>> {
    this.declareRetiredMigrations(RETIRED_MIGRATION_IDS)
    const api = this.ctx.api
    // `execution.placement: hub-only` guarantees ctx.records is present.
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('notifiers (hub) needs ctx.records — check execution.placement')
    }
    // Declare notification-targets BEFORE first store access.
    await records.declare(notifiersRecordKinds)
    const descriptors = notifierDescriptors()
    const store = TargetStore.of(records, descriptors, { logger: this.ctx.logger })

    const smtpClient: EmailSmtpClient | undefined =
      api !== undefined
        ? {
            sendEmail: async (input) => {
              const result = await api.smtpProvider.sendEmail.mutate({
                to: typeof input.to === 'string' ? input.to : [...input.to],
                subject: input.subject,
                text: input.text,
                ...(input.html !== undefined ? { html: input.html } : {}),
                ...(input.images !== undefined ? { images: [...input.images] } : {}),
                ...(input.from !== undefined ? { from: input.from } : {}),
                ...(input.addonId !== undefined ? { addonId: input.addonId } : {}),
                ...(input.instanceId !== undefined ? { instanceId: input.instanceId } : {}),
              })
              return { messageId: result.messageId }
            },
            // The linked sender is found among the instances that serve `smtp-provider` — a relay,
            // or a Google account through its kind's `alsoServes`. A holder that could not answer
            // is a failure, never "gone" (D49).
            resolveSender: async (instanceId) => {
              const listed = await instancesOfCap(instanceSourceOverApi(api), EMAIL_SENDER_CAP)
              const found = listed.instances.find((entry) => entry.instance.id === instanceId)
              if (found !== undefined) return { addonId: found.addonId, instanceId }
              if (listed.unreadable.length > 0) {
                const holders = listed.unreadable.map((entry) => entry.addonId).join(', ')
                throw new Error(`email: the mail senders of ${holders} could not be read`)
              }
              return null
            },
          }
        : undefined

    const adapters = buildNotifierAdapters(smtpClient, {
      logger: this.ctx.logger.child('email'),
      ...(this.ctx.peerBytes !== undefined ? { peerBytes: this.ctx.peerBytes } : {}),
    })
    const runtime = createNotificationOutputRuntime({
      store,
      adapters,
      logger: this.ctx.logger.child('notification-output'),
      ...(api !== undefined && this.ctx.peerBytes !== undefined
        ? {
            artifactSource: createArtifactSource({
              artifacts: api.artifacts,
              peerBytes: this.ctx.peerBytes,
            }),
          }
        : {}),
      ...(api !== undefined
        ? { readPublicEndpoint: publicEndpointReaderFrom(api.localNetwork) }
        : {}),
      iconUrlFor,
      iconMediaTypeFor,
    })
    const provider = runtime.provider

    // ONE `addon-routes` provider owns the `notifiers` route id, so the brand
    // icons and the test-notification samples travel in a single route set —
    // two providers sharing the id would collide on path matching.
    //
    //   GET /addon/notifiers/icons/<kind>    brand icon (`iconUrlFor` stamps it
    //                                        onto each kind descriptor above)
    //   GET /addon/notifiers/samples/<name>  test media the operator can attach
    //                                        without an internet connection
    const routeProvider = buildAddonRouteProvider(NOTIFIERS_ADDON_ID, [
      ...iconRoutes(),
      ...sampleRoutes(),
    ])

    this.ctx.logger.info('NotifiersAddon initialized', {
      meta: { adapterCount: adapters.length },
    })

    const instances = buildNotificationTargetInstances(
      records,
      notifierInstancesSpec({
        adapters,
        descriptors,
        kinds: notifiersRecordKinds,
        mintId: () => randomUUID(),
        probeCredentials: (input) =>
          provider.probeTargetConfig({
            kind: input.kind,
            config: { ...input.config },
            ...(input.targetId !== undefined ? { targetId: input.targetId } : {}),
          }),
        testDraft: (input) => runtime.testDraft(input),
        iconUrlFor,
        iconMediaTypeFor,
      }),
      // A create with no session is owned by the break-glass admin (planning#946).
      { logger: this.ctx.logger, breakGlassAdmin: breakGlassAdminFrom(api) },
    )

    // The viewer's add form reads the kind catalogue through `nc.listTargetKinds`.
    const ncHandlers = makeNcTargetHandlers({ provider })

    return {
      providers: [
        { capability: notificationOutputCapability, provider },
        { capability: integrationInstancesCapability, provider: instances },
        { capability: addonRoutesCapability, provider: routeProvider },
      ],
      customActions: ncTargetActions,
      actionHandlers: ncHandlers,
    }
  }

  protected async onShutdown(): Promise<void> {
    this.ctx.logger.info('NotifiersAddon shut down')
  }
}

export default NotifiersAddon
