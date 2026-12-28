/**
 * What a running automation needs from the process that hosts it. Everything it touches
 * arrives here, so one process can host many automations and a spec can host one on fakes.
 */
import { coreBlockIdFromAddonId } from '../../capabilities/core-blocks.cap.js'
import type { AddonContext } from '../../interfaces/addon.js'
import type { IScopedLogger, LogTags } from '../../interfaces/logging.js'
import type { TimerHandle } from '../hold.js'
import type { HttpFetch, TcpConnect } from '../reach-steps.js'

/** Time as an automation reads it: the clock and every timer it arms. */
export interface AutomationClock {
  now(): number
  setTimeout(fn: () => void, ms: number): TimerHandle
  clearTimeout(handle: TimerHandle): void
  setInterval(fn: () => void, ms: number): TimerHandle
  clearInterval(handle: TimerHandle): void
}

export interface AutomationHost {
  /** The block whose run ledger this automation writes; null = not a block, so it keeps no ledger. */
  readonly blockId: string | null
  /** What the log calls the process or the runtime when there is no block id. */
  readonly ownerId: string
  readonly api: AddonContext['api']
  readonly eventBus: Pick<AddonContext['eventBus'], 'subscribe'>
  readonly logger: IScopedLogger
  readonly clock: AutomationClock
  readonly fetch: HttpFetch
  readonly connect: TcpConnect
}

/** The structured fields the automation's own log lines carry beside `tags`. */
interface AutomationLogExtras {
  readonly tags?: LogTags
  readonly [field: string]: unknown
}

/** The host's logger, as the automation's lines call it. */
export interface AutomationLog {
  debug(message: string, extras?: AutomationLogExtras): void
  info(message: string, extras?: AutomationLogExtras): void
  warn(message: string, extras?: AutomationLogExtras): void
  error(message: string, extras?: AutomationLogExtras): void
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Resolved at each call, never captured: a test that replaces the globals is seen. */
export const systemAutomationClock: AutomationClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle),
}

/**
 * Open a TCP connection and close it again: resolves when the port answered. The module is asked
 * for at run time because this package is also bundled for browsers, where no probe ever runs.
 */
export const tcpConnectFromProcess: TcpConnect = async (host, port, timeoutMs) => {
  const net = process.getBuiltinModule('node:net')
  await new Promise<void>((resolve, reject) => {
    const socket = net.connect({ host, port })
    const done = (error?: Error): void => {
      socket.destroy()
      if (error === undefined) resolve()
      else reject(error)
    }
    socket.setTimeout(timeoutMs, () => done(new Error(`timed out after ${timeoutMs / 1000} s`)))
    socket.once('connect', () => done())
    socket.once('error', (error) => done(error))
  })
}

/** The host of a block that has a process of its own: its addon context and the system clock. */
export function automationHostOf(
  ctx: Pick<AddonContext, 'id' | 'api' | 'eventBus' | 'logger'>,
): AutomationHost {
  return {
    blockId: coreBlockIdFromAddonId(ctx.id),
    ownerId: ctx.id,
    api: ctx.api,
    eventBus: ctx.eventBus,
    logger: ctx.logger,
    clock: systemAutomationClock,
    fetch: globalThis.fetch,
    connect: tcpConnectFromProcess,
  }
}
