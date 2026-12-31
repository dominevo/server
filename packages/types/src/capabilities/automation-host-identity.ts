/**
 * Who the shared automation host is, and whom it may act for (D1339). Schema-free: the kernel of a
 * runner reads it (D28).
 */
import { coreBlockIdFromAddonId } from './core-block-addon-id.js'

export const AUTOMATION_HOST_ADDON_ID = 'automation-host'

/** The host's runner id, `resolveRunnerId(decl, 'automation-host')`: alone in its group. */
export const AUTOMATION_HOST_RUNNER_ID = AUTOMATION_HOST_ADDON_ID

/**
 * Whether the runner `runnerId` may make a call as `actingAddonId`: only the automation host, and
 * only as a core block. A hosted block's calls then carry the same identity as a block with a
 * process of its own (run ledger, actor of a device command).
 */
export function mayActForBlock(runnerId: string, actingAddonId: string): boolean {
  return runnerId === AUTOMATION_HOST_RUNNER_ID && coreBlockIdFromAddonId(actingAddonId) !== null
}

/**
 * Why a manifest may not be loaded: it asks to share the host's runner, which only the host
 * itself may run in (its runner is what may act as a core block). Null when it asks for nothing
 * reserved.
 */
export function reservedRunnerRefusal(addonId: string, group: string | undefined): string | null {
  return addonId !== AUTOMATION_HOST_ADDON_ID && group === AUTOMATION_HOST_RUNNER_ID
    ? `reserved-runner: "${addonId}" declares execution.group "${AUTOMATION_HOST_RUNNER_ID}", which is reserved for the automation host; the addon is not loaded`
    : null
}

/** The runner id the alert of a host that does not answer is filed under, and cleared by. */
export const AUTOMATION_HOST_ALERT_ID = 'automation-host-answering'

/**
 * What an `addon.runner-failed` of the shared host or of one of its automations is about, when it
 * is not a runner the crash breaker gave up on. Each has its own words.
 */
export const AUTOMATION_NOTICES = ['host-restarted', 'host-left-out', 'automation-stopped'] as const
export type AutomationNotice = (typeof AUTOMATION_NOTICES)[number]

export function automationNoticeOf(value: unknown): AutomationNotice | null {
  return AUTOMATION_NOTICES.find((notice) => notice === value) ?? null
}
