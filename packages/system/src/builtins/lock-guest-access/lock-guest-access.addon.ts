/**
 * lock-guest-access — temporary guest PINs for a lock (planning#1234, D1182).
 *
 * Hub-only and vendor-neutral: it never talks to a lock, only to `lock-credentials`. The
 * grants are persisted in this addon's per-device store (no PIN among them) and
 * reconciled at boot and every minute; a lock coming back online retries a pending
 * revoke at once. An unlock by a guest whose window is over raises a security alert.
 */
import {
  BaseAddon,
  EventCategory,
  LockOperationSchema,
  deviceRemovalHookCapability,
  errMsg,
  isEvent,
  lockGuestAccessCapability,
  type ILockGuestAccessProvider,
  type ProviderRegistration,
} from '@dominevo/types'
import { parseConfirmedStateChanged } from '../shared/device-state-changed.js'
import { GuestAccessReconciler } from './reconciler.js'
import { GRANTS_KEY, createGuestRemovalHook } from './removal-hook.js'

/** The expiry authority's pace; a pass reads state and decides, so a late tick is harmless. */
const RECONCILE_INTERVAL_MS = 60_000

export class LockGuestAccessAddon extends BaseAddon<Record<string, unknown>> {
  private timer: ReturnType<typeof setInterval> | null = null

  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const { api, logger, settings } = this.ctx
    if (settings === undefined) {
      logger.error('lock-guest-access: no settings store, guest access is unavailable')
      return []
    }
    const reconciler = new GuestAccessReconciler({
      logger: logger.child('lock-guest-access'),
      now: () => Date.now(),
      newGrantId: () => crypto.randomUUID(),
      store: {
        load: async (deviceId) => (await settings.readDeviceStore(deviceId))[GRANTS_KEY],
        save: async (deviceId, grants) => {
          await settings.writeDeviceStore(deviceId, { [GRANTS_KEY]: grants })
        },
        listDeviceIds: async () => {
          const ids = await settings.listDeviceStoreIds()
          const withGrants: number[] = []
          for (const id of ids) {
            const row = await settings.readDeviceStore(id)
            if (Array.isArray(row[GRANTS_KEY])) withGrants.push(id)
          }
          return withGrants
        },
      },
      lock: {
        createUser: (input) => api.lockCredentials.createUser.mutate(input),
        setCredential: (input) =>
          api.lockCredentials.setCredential.mutate({ ...input, kind: 'pin' }),
        setUserEnabled: (input) => api.lockCredentials.setUserEnabled.mutate(input),
        clearCredential: (input) =>
          api.lockCredentials.clearCredential.mutate({ ...input, kind: 'pin' }),
        deleteUser: (input) => api.lockCredentials.deleteUser.mutate(input),
        refreshUsers: async (input) => {
          await api.lockCredentials.refreshUsers.mutate(input)
        },
      },
      alerts: {
        raise: async (alert) => {
          await api.alerts.emit.mutate(alert)
        },
        clear: async (alertId) => {
          await api.alerts.update.mutate({
            alertId,
            patch: { status: 'completed', updatedAt: Date.now() },
          })
        },
      },
    })

    const pass = (): void => {
      void reconciler.reconcileAll().catch((err: unknown) => {
        logger.error('lock-guest-access: reconcile pass failed', { meta: { error: errMsg(err) } })
      })
    }
    pass()
    this.timer = setInterval(pass, RECONCILE_INTERVAL_MS)
    this.timer.unref?.()
    this.ctx.addDisposer(async () => this.stop())

    this.ctx.addDisposer(
      this.ctx.eventBus.subscribe({ category: EventCategory.DeviceOnline }, (event) => {
        if (!isEvent(event, EventCategory.DeviceOnline)) return
        void reconciler.onDeviceOnline(event.data.deviceId).catch((err: unknown) => {
          logger.error('lock-guest-access: retry on reachability failed', {
            tags: { deviceId: event.data.deviceId },
            meta: { error: errMsg(err) },
          })
        })
      }),
    )
    this.ctx.addDisposer(
      this.ctx.eventBus.subscribe({ category: EventCategory.DeviceStateChanged }, (event) => {
        // What the lock REPORTED, never a held command (D1061).
        const data = parseConfirmedStateChanged(event.data)
        if (data === null || data.capName !== 'lock-control') return
        const op = LockOperationSchema.safeParse(data.slice['lastOperation'])
        if (!op.success) return
        void reconciler.onLockOperation(data.deviceId, op.data).catch((err: unknown) => {
          logger.error('lock-guest-access: unlock check failed', {
            tags: { deviceId: data.deviceId },
            meta: { error: errMsg(err) },
          })
        })
      }),
    )

    const provider: ILockGuestAccessProvider = {
      createGuestAccess: (input) => reconciler.create(input),
      listGuestAccess: (input) => reconciler.list(input.deviceId),
      revokeGuestAccess: (input) => reconciler.revoke(input.grantId),
    }
    logger.info('lock-guest-access started')
    return [
      {
        capability: lockGuestAccessCapability,
        provider,
      },
      {
        capability: deviceRemovalHookCapability,
        provider: createGuestRemovalHook({
          readDeviceStore: (id) => settings.readDeviceStore(id),
          clearDeviceStore: (id) => settings.clearDeviceStore(id),
          listDeviceStoreIds: () => settings.listDeviceStoreIds(),
        }),
      },
    ]
  }

  protected async onShutdown(): Promise<void> {
    this.stop()
  }

  private stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }
}
