/**
 * The door to the shared automation host (D1339): the capability is answered to `core-blocks`
 * alone, so it is reached through the hub's registry, stating this addon as the caller, and its
 * process is restarted through the same `$process` plane every runner is supervised by.
 */
import {
  AUTOMATION_HOST_RUNNER_ID,
  CORE_BLOCKS_ADDON_ID,
  type IAutomationHostProvider,
} from '@dominevo/types'
import type { AutomationHostPort } from './automation-host-port.js'

export interface AutomationHostDoorDeps {
  /** The registered provider now, if any. */
  readonly provider: () => IAutomationHostProvider | null | undefined
  /** `$process.restart`: the old process is gone when it answers. */
  readonly restartRunner: (name: string) => Promise<{ success: boolean; reason?: string }>
}

export function automationHostDoor(deps: AutomationHostDoorDeps): AutomationHostPort {
  const provider = (): IAutomationHostProvider => {
    const found = deps.provider()
    if (!found) throw new Error('no automation host is registered on this node yet')
    return found
  }
  return {
    apply: async (input) =>
      provider().applyBlocks({ ...input, callerAddonId: CORE_BLOCKS_ADDON_ID }),
    ping: async () => provider().ping({ callerAddonId: CORE_BLOCKS_ADDON_ID }),
    restart: async () => {
      const answer = await deps.restartRunner(AUTOMATION_HOST_RUNNER_ID)
      if (!answer.success) {
        throw new Error(`the automation host was not restarted: ${answer.reason ?? 'no reason'}`)
      }
    },
  }
}
