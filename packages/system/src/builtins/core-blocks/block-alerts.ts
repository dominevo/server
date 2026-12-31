/**
 * The operator alert of something that stopped for good, on the channel a crash-looping process
 * uses (D877): the alert centre renders it, the notification centre carries it, and a `running`
 * state of the same runner id dismisses it. A hosted automation has no process to raise it.
 */
import { randomUUID } from 'node:crypto'
import { type AutomationNotice, EventCategory, type IEventBus } from '@dominevo/types'

export interface BlockAlert {
  /** The runner id the alert is filed under, and cleared by. */
  readonly runnerId: string
  readonly name: string
  readonly error: string
  /** Which of the automation notices this is: the words are chosen by it. */
  readonly notice: AutomationNotice
}

export interface BlockAlerts {
  raise(alert: BlockAlert): void
  clear(runnerId: string): void
}

/** The runner ids of this node whose alert is still open. */
export function openRunnerAlerts(
  alerts: readonly { readonly id: string; readonly status: string }[],
  nodeId: string,
): string[] {
  const prefix = `runner:${nodeId}:`
  return alerts
    .filter((alert) => alert.status !== 'dismissed' && alert.id.startsWith(prefix))
    .map((alert) => alert.id.slice(prefix.length))
}

export function createBlockAlerts(eventBus: Pick<IEventBus, 'emit'>, nodeId: string): BlockAlerts {
  const source = (runnerId: string) => ({ type: 'core' as const, id: runnerId, nodeId })
  return {
    raise: ({ runnerId, name, error, notice }) =>
      eventBus.emit({
        id: randomUUID(),
        timestamp: new Date(),
        source: source(runnerId),
        category: EventCategory.AddonRunnerFailed,
        data: {
          runnerId,
          nodeId,
          addonIds: [runnerId],
          notice,
          displayName: name,
          lastError: error,
        },
      }),
    clear: (runnerId) =>
      eventBus.emit({
        id: randomUUID(),
        timestamp: new Date(),
        source: source(runnerId),
        category: EventCategory.ProcessStateChanged,
        data: { runnerId, nodeId, addonIds: [runnerId], state: 'running' },
      }),
  }
}
