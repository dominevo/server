/**
 * The hub half of the runner -> hub route for specs: the REAL `MoleculerService`, with the
 * collaborators the capability route does not touch stubbed out. The spec that uses it mocks
 * `createBroker` with a `Fake` transporter and a node id of its own.
 */
import type { CapabilityRegistry } from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import { CapabilityService } from '../../core/capability/capability.service.js'
import type { ConfigService } from '../../core/config/config.service.js'
import type { EventBusService } from '../../core/events/event-bus.service.js'
import type { LoggingService } from '../../core/logging/logging.service.js'
import { MoleculerService } from '../../core/moleculer/moleculer.service.js'
import type { StreamProbeService } from '../../core/streaming/stream-probe.service.js'

export function quietLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

export function hubService(registry: CapabilityRegistry): MoleculerService {
  const eventBus = {
    emit: () => undefined,
    subscribe: () => () => undefined,
    getRecent: () => [],
    attachBroker: () => undefined,
  } as unknown as EventBusService
  const config = {
    get: () => undefined,
    readAddonGlobalStrict: () => ({}),
  } as unknown as ConfigService
  const logging = {
    createLogger: () => quietLogger(),
    writeFromWorker: () => undefined,
  } as unknown as LoggingService
  const capability = new CapabilityService()
  capability.setRegistry(registry)
  return new MoleculerService(
    eventBus,
    config,
    logging,
    capability,
    {} as unknown as StreamProbeService,
  )
}

/** What refused a call, and how long it took to say so. */
export async function refusalOf(call: Promise<unknown>): Promise<{ message: string; ms: number }> {
  const startedAt = Date.now()
  try {
    const answer = await call
    return { message: `ANSWERED ${JSON.stringify(answer)}`, ms: Date.now() - startedAt }
  } catch (err) {
    return {
      message: err instanceof Error ? err.message : String(err),
      ms: Date.now() - startedAt,
    }
  }
}
