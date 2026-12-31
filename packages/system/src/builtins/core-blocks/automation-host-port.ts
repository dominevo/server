/** What the block supervisor needs of the shared automation host (D1339). */
import type {
  AutomationHostApplyInput,
  AutomationHostApplyResult,
  AutomationHostPingResult,
} from '@dominevo/types'

export interface AutomationHostPort {
  apply(input: AutomationHostApplyInput): Promise<AutomationHostApplyResult>
  ping(): Promise<AutomationHostPingResult>
  /** End the host's process and start an empty one. Resolves once the old process is gone. */
  restart(): Promise<void>
}
