import type { IScopedLogger } from '@dominevo/types'
import type { DeviceFaultButtonSubject } from './device-fault-buttons.js'
import type { NcOutboxSystemEvent } from './dispatcher.js'

/** The two center deps the narrowing reads; both absent means no Confirm button at all. */
export interface AcknowledgeableFaultDeps {
  readonly acknowledgeDeviceFault?: unknown
  readonly acknowledgeableFaultCodes?: (deviceId: number) => Promise<readonly string[]>
}

/**
 * The device-fault subject narrowed to the codes whose declared fault type is
 * acknowledgeable on THIS device (`error.listFaultTypes`), so a Confirm button
 * is never minted only to be refused. A skipped code is logged with the device
 * tag. No acknowledger wired, or a catalog that cannot be read, narrows to none.
 */
export async function acknowledgeableSubject(input: {
  readonly deps: AcknowledgeableFaultDeps
  readonly logger: IScopedLogger
  readonly deviceId: number
  readonly ruleId: string
  readonly subject: NcOutboxSystemEvent | undefined
}): Promise<DeviceFaultButtonSubject | undefined> {
  const { deps, logger, deviceId, ruleId, subject } = input
  if (subject === undefined) return undefined
  const frozen = subject.faultCodes ?? []
  if (subject.kind !== 'device-attention-required' || frozen.length === 0) {
    return { kind: subject.kind, faultCodes: frozen }
  }
  const read = deps.acknowledgeableFaultCodes
  let allowed: ReadonlySet<string> = new Set()
  if (read !== undefined && deps.acknowledgeDeviceFault !== undefined) {
    try {
      allowed = new Set(await read(deviceId))
    } catch (error: unknown) {
      logger.warn('device fault catalog unreadable, no Confirm button', {
        tags: { deviceId },
        meta: { ruleId, error: error instanceof Error ? error.message : String(error) },
      })
    }
  }
  const kept = frozen.filter((code) => allowed.has(code))
  const skipped = frozen.filter((code) => !allowed.has(code))
  if (skipped.length > 0 && read !== undefined) {
    logger.info('device fault has no Confirm button: the device cannot acknowledge it', {
      tags: { deviceId },
      meta: { ruleId, skipped },
    })
  }
  return { kind: subject.kind, faultCodes: kept }
}
