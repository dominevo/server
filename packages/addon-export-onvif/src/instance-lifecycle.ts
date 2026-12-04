/**
 * What a change to an export target does to the cameras it serves, live (parity with export-hap):
 * deleting or disabling stops its endpoints and removes their macvlan proxies; editing the
 * credentials, the addressing or the macvlan fields restarts them; editing the first port moves
 * them (the identity — uuid, MAC — stays, so an NVR finds them again by discovery); a no-op save
 * touches nothing. Changes run one at a time.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { OnvifInstanceRow } from './device-export-provider.js'
import type { OnvifEndpointBody } from './settings-schema.js'

export type InstanceChange = 'created' | 'updated' | 'enabled' | 'deleted'

export interface ResolvedInstance {
  readonly row: OnvifInstanceRow
  readonly enabled: boolean
}

export interface LifecycleDeps {
  readonly logger: IScopedLogger
  readonly read: (instanceId: string) => Promise<ResolvedInstance | null>
  readonly start: (instance: OnvifInstanceRow, endpoint: OnvifEndpointBody) => Promise<void>
  readonly stopInstance: (instanceId: string) => Promise<void>
  readonly endpoints: (instanceId: string) => readonly OnvifEndpointBody[]
  readonly reassignPorts: (instanceId: string, basePort: number) => Promise<void>
  readonly clearIps: (instanceId: string) => Promise<void>
  readonly dropInstance: (instanceId: string) => Promise<unknown>
  readonly pruneNames: (instanceId: string) => Promise<void>
}

interface Applied {
  readonly restartKey: string
  readonly macvlanKey: string
  readonly basePort: number | undefined
}

function appliedOf(row: OnvifInstanceRow): Applied {
  const b = row.body
  return {
    restartKey: JSON.stringify([
      b.username ?? '',
      b.password ?? '',
      b.addressing ?? 'port',
      b.macvlanNetwork ?? '',
    ]),
    macvlanKey: JSON.stringify([b.macvlanNetwork ?? '', b.macvlanIpRangeStart ?? '']),
    basePort: b.basePort,
  }
}

export class InstanceLifecycle {
  private readonly applied = new Map<string, Applied>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: LifecycleDeps) {}

  /** Record what is running at boot, so the first save of an unchanged target is a no-op. */
  remember(row: OnvifInstanceRow): void {
    this.applied.set(row.id, appliedOf(row))
  }

  apply(instanceId: string, change: InstanceChange): Promise<void> {
    const run = this.queue.then(() => this.applyNow(instanceId, change))
    this.queue = run.catch(() => undefined)
    return run.catch((err: unknown) => {
      this.deps.logger.warn('ONVIF target change could not be applied', {
        meta: { instanceId, change, error: err instanceof Error ? err.message : String(err) },
      })
    })
  }

  private async applyNow(instanceId: string, change: InstanceChange): Promise<void> {
    const { deps } = this
    if (change === 'deleted') {
      await deps.stopInstance(instanceId)
      await deps.dropInstance(instanceId)
      await deps.pruneNames(instanceId)
      this.applied.delete(instanceId)
      return
    }
    const resolved = await deps.read(instanceId)
    if (resolved === null || !resolved.enabled) {
      await deps.stopInstance(instanceId)
      this.applied.delete(instanceId)
      return
    }
    const next = appliedOf(resolved.row)
    const before = this.applied.get(instanceId)
    if (
      change === 'updated' &&
      before !== undefined &&
      before.restartKey === next.restartKey &&
      before.macvlanKey === next.macvlanKey &&
      before.basePort === next.basePort
    ) {
      return
    }
    await deps.stopInstance(instanceId)
    if (before !== undefined && before.macvlanKey !== next.macvlanKey)
      await deps.clearIps(instanceId)
    if (before !== undefined && before.basePort !== next.basePort && next.basePort !== undefined) {
      await deps.reassignPorts(instanceId, next.basePort)
    }
    this.applied.set(instanceId, next)
    for (const endpoint of deps.endpoints(instanceId)) {
      if (endpoint.exposed) await deps.start(resolved.row, endpoint)
    }
  }
}
