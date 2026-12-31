import { z } from 'zod'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * automation-host — the ONE process that runs the automations made in the app (D1339): Customize
 * links and automations of the editor that carry no "Run code" step.
 *
 * Internal and admin-only: its one caller is `core-blocks`' supervisor, which sends the WHOLE set
 * of hosted blocks on every converge (idempotent), like the composer (D659).
 */

export {
  AUTOMATION_HOST_ADDON_ID,
  AUTOMATION_HOST_ALERT_ID,
  AUTOMATION_HOST_RUNNER_ID,
  AUTOMATION_NOTICES,
  type AutomationNotice,
  automationNoticeOf,
  mayActForBlock,
  reservedRunnerRefusal,
} from './automation-host-identity.js'

export const HostedAutomationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  updatedAt: z.number(),
  /** The recipe the block's code carries; the host validates each one on its own. */
  recipe: z.unknown(),
})
export type HostedAutomation = z.infer<typeof HostedAutomationSchema>

export const AutomationHostApplyInputSchema = z.object({
  /** False when the `core_blocks` read failed: then nothing may be stopped (D49). */
  storeLoaded: z.boolean(),
  /** The whole set, in the order they are to be started. */
  blocks: z.array(HostedAutomationSchema),
  /** Operator restarts: rebuild these even when unchanged. */
  restartBlockIds: z.array(z.string()),
  /** The transport's stamp: only `core-blocks` is answered. */
  callerAddonId: z.string().optional(),
})
export type AutomationHostApplyInput = z.infer<typeof AutomationHostApplyInputSchema>

export const HostedAutomationVerdictSchema = z.object({
  blockId: z.string(),
  status: z.enum(['running', 'failed']),
  reason: z.string().optional(),
  /** Failed for good: not built again until it is saved or restarted. */
  givenUp: z.boolean().optional(),
})
export type HostedAutomationVerdict = z.infer<typeof HostedAutomationVerdictSchema>

export const AutomationHostApplyResultSchema = z.object({
  /** False when the host started and stopped nothing (store not loaded). */
  acted: z.boolean(),
  blocks: z.array(HostedAutomationVerdictSchema),
  /** Every block with a live runtime after this apply: the ones nothing else may run. */
  runningBlockIds: z.array(z.string()),
})
export type AutomationHostApplyResult = z.infer<typeof AutomationHostApplyResultSchema>

export const AutomationHostPingInputSchema = z.object({
  /** The transport's stamp: only `core-blocks` is answered. */
  callerAddonId: z.string().optional(),
})
export type AutomationHostPingInput = z.infer<typeof AutomationHostPingInputSchema>

export const AutomationHostPingResultSchema = z.object({
  /** New at every start of the host process: a changed value means it holds nothing. */
  instanceId: z.string(),
})
export type AutomationHostPingResult = z.infer<typeof AutomationHostPingResultSchema>

export const automationHostCapability = {
  name: 'automation-host',
  scope: 'system',
  mode: 'singleton',
  internal: true,
  // No HTTP route: `core-blocks` reaches it through the hub's registry, nobody else asks it.
  mount: { kind: 'skip' },
  methods: {
    ping: method(AutomationHostPingInputSchema, AutomationHostPingResultSchema, { auth: 'admin' }),
    /** Not `apply`: tRPC reserves it as a router key. */
    applyBlocks: method(AutomationHostApplyInputSchema, AutomationHostApplyResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: {
    notOperatorFacing: 'runs the automations made in the app — an engine, not an action',
  },
} as const satisfies CapabilityDefinition

export type IAutomationHostProvider = InferProvider<typeof automationHostCapability>
