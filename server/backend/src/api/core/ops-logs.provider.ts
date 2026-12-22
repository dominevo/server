/**
 * The ports `system.readLogs` reads through: the same `readLogHistory` the `logs.query` router uses
 * (ring first, a log-destination for older lines), so nothing here reads a file or a store of its own.
 */
import type { IScopedLogger, LogEntry, LogReadQuery } from '@dominevo/types'
import {
  DEFAULT_LOG_SOURCE,
  RING_LOG_SOURCE,
  readLogHistory,
  type LogHistoryPage,
} from '../../core/logging/log-history.js'
import type { LoggingService } from '../../core/logging/logging.service.js'
import type { OpsLogsPorts } from '../../core/logging/ops-logs.js'
import { hubLocalDestinations, type LogDestinationRegistry } from './logs.router.js'

function entryMs(entry: LogEntry): number {
  const ts: unknown = entry.timestamp
  if (ts instanceof Date) return ts.getTime()
  if (typeof ts === 'number') return ts
  if (typeof ts === 'string') return Date.parse(ts)
  return 0
}

export function buildOpsLogsPorts(deps: {
  readonly logging: LoggingService
  readonly registry: LogDestinationRegistry | null
  readonly logger: IScopedLogger
}): OpsLogsPorts {
  const destination = (addonId: string) =>
    hubLocalDestinations(deps.registry).find(([id]) => id === addonId)?.[1] ?? null
  return {
    readPage: async (source: string, query: LogReadQuery): Promise<LogHistoryPage> =>
      readLogHistory({
        query,
        source,
        tail: deps.logging.query({}),
        provider: source === RING_LOG_SOURCE ? null : destination(source),
      }),
    persistedSource: async () => {
      const provider = destination(DEFAULT_LOG_SOURCE)
      if (provider === null || provider.describeRead === undefined) return null
      const caps = await provider.describeRead()
      return caps.readable
        ? { addonId: DEFAULT_LOG_SOURCE, retentionDays: caps.retentionDays }
        : null
    },
    ringOldestMs: () => {
      const tail = deps.logging.query({})
      const oldest = tail.at(-1)
      return oldest === undefined ? null : entryMs(oldest)
    },
    logFailure: (part, error) =>
      deps.logger.warn(
        `ops read failed: logs: ${part}: ${error instanceof Error ? error.message : String(error)}`,
        { tags: { part } },
      ),
  }
}
