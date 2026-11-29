import type { IScopedLogger } from '@dominevo/types'
import type { BridgeHost } from './bridge-host.js'

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * The `X-HM://…` pairing URI of the BRIDGE accessory, the one that carries every non-camera device.
 *
 * `undefined` while the bridge is not published (it is lazy: nothing routed onto it yet) or when
 * `setupURI()` throws. Failures log at debug; the setup block then shows the code and the note
 * without a QR.
 */
export function bridgeSetupUri(host: BridgeHost, logger: IScopedLogger): string | undefined {
  const accessory = host.accessory
  if (accessory === null) return undefined
  try {
    return accessory.setupURI()
  } catch (err) {
    logger.debug('export-hap: bridge setupURI failed', { meta: { error: errMsg(err) } })
    return undefined
  }
}
