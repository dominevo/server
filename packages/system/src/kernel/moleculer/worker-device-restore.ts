/**
 * Worker-side device restore helper.
 *
 * Shared by `process-runner` (single-addon subprocess) and
 * `group-runner` (group subprocess). Calls the worker addon's
 * `restoreDevices(SavedDevice[])` with devices read from the hub's
 * `device-manager` capability. Blocks on the `system.ready-state`
 * readiness of the hub's `device-manager` via
 * `ReadinessRegistry.awaitReady`, then issues the calls ONCE.
 *
 * Lives in its own module so it can be imported without triggering
 * the runner entry-point side effects (each runner is also an
 * executable that calls `main()` at import time).
 */
import { errMsg, ReadinessRegistry, ReadinessTimeoutError } from '@dominevo/types/addon'
import type { IDominevoAddon, IEventBus, IScopedLogger } from '@dominevo/types'
import { type RestoreLogger, restoreFromPersistedRows } from './persisted-device-rows.js'

type RunnerRestoreLogger =
  | IScopedLogger
  | {
      info?: (m: string) => void
      warn?: (m: string) => void
      debug?: (m: string) => void
    }

export async function runWorkerDeviceRestoreWithRetry(
  addon: IDominevoAddon,
  context: {
    api?: unknown
    eventBus?: IEventBus
    logger?:
      | IScopedLogger
      | {
          info?: (m: string) => void
          warn?: (m: string) => void
          debug?: (m: string) => void
        }
  },
  addonId: string,
  sourceNodeId: string,
): Promise<void> {
  // `context.logger` is the runner's hub-forwarding logger (process-runner
  // / group-runner pass a `createRemoteLogger`), so these diagnostics reach
  // the hub `LogManager` like any other addon log. The logger is typed
  // optional, so every call is optional-chained; trace lines use `debug`,
  // skips/failures use `warn`.
  const log = context.logger
  log?.debug?.(`[worker-restore] entry: addon="${addonId}" sourceNodeId="${sourceNodeId}"`)
  const restoreFn = (
    addon as {
      restoreDevices?: (saved: readonly unknown[]) => Promise<void>
    }
  ).restoreDevices
  if (typeof restoreFn !== 'function') {
    log?.warn?.(`[worker-restore] "${addonId}": no restoreDevices function — skipping`)
    return
  }

  const api = context.api
  if (!api) {
    log?.warn?.(`[worker-restore] "${addonId}": context.api missing — skipping`)
    return
  }
  const bus = context.eventBus
  if (!bus) {
    log?.warn?.(`[worker-restore] "${addonId}": context.eventBus missing — skipping`)
    return
  }

  const shared =
    (
      context as {
        kernel?: {
          readinessRegistry?: import('@dominevo/types').IReadinessRegistry
        }
      }
    ).kernel?.readinessRegistry ?? null
  const registry =
    shared ??
    new ReadinessRegistry({
      eventBus: bus,
      sourceNodeId,
      logger: context.logger as IScopedLogger | undefined,
    })
  log?.debug?.(`[worker-restore] "${addonId}": awaiting device-manager readiness on hub...`)
  try {
    await registry.awaitReady(
      'device-manager',
      { type: 'node', nodeId: 'hub' },
      { timeoutMs: 60_000 },
    )
    log?.debug?.(`[worker-restore] "${addonId}": device-manager READY`)
  } catch (err) {
    if (err instanceof ReadinessTimeoutError) {
      context.logger?.warn?.(
        `[worker-restore] device-manager not ready within ${err.waitedMs}ms — skipping for "${addonId}"`,
      )
      return
    }
    throw err
  } finally {
    if (!shared && registry instanceof ReadinessRegistry) registry.close()
  }

  try {
    const deviceManager = Reflect.get(api as object, 'deviceManager') as {
      listPersistedByAddon: {
        query: (i: { addonId: string }) => Promise<unknown>
      }
      loadConfig: { query: (i: { deviceId: number }) => Promise<unknown> }
    }
    log?.debug?.(`[worker-restore] "${addonId}": calling listPersistedByAddon...`)
    // One failed config read costs one row; a failed list is retried (planning#1508).
    await restoreFromPersistedRows({
      addonId,
      logger: restoreLoggerOf(log),
      listRows: () => deviceManager.listPersistedByAddon.query({ addonId }),
      loadConfig: (deviceId) => deviceManager.loadConfig.query({ deviceId }),
      acceptsUnreadRows: addon.acceptsUnreadConfigRows === true,
      toSaved: ({ row, config, unread }) => ({
        id: row.id,
        stableId: row.stableId,
        type: row.type,
        name: row.name,
        parentDeviceId: row.parentDeviceId,
        config,
        ...(unread ? { configUnread: true } : {}),
      }),
      deliver: (savedDevices) => restoreFn.call(addon, savedDevices),
      onDelivered: (count) => {
        // "restore pass complete", not "restored N": the addon's own restore
        // logs the honest restored/failed split (a per-device failure is
        // handed to the bounded retry, D347 — it is not part of this pass).
        log?.info?.(
          `[worker-restore] "${addonId}": restore pass complete for ${count} persisted device(s)`,
        )
      },
    })
  } catch (err) {
    log?.warn?.(`[worker-restore] "${addonId}": restoreDevices threw: ${errMsg(err)}`)
  }
}

/** The runner's loose logger as the restore reader's: lines without a scoped logger lose their tags. */
function restoreLoggerOf(log: RunnerRestoreLogger | undefined): RestoreLogger {
  if (log !== undefined && 'error' in log) return log
  return {
    info: (message) => log?.info?.(message),
    warn: (message) => log?.warn?.(message),
    error: (message) => log?.warn?.(message),
  }
}
