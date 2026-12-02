/**
 * The `ai-actions` provider of the Notification Center owner (#747): the
 * notification-rule draft. The ports are the shared lazy wiring of
 * `@dominevo/types`; only the delivery targets are this addon's own read
 * (`readNcTargets`, the same one the dispatcher uses).
 */
import {
  type AddonApi,
  buildAiActionsProvider,
  type IAiActionsProvider,
  type IScopedLogger,
  instanceSourceOverApi,
  type LazyAiActionsDeps,
  lazyAiActionsWiring,
  ncRuleDraftAction,
  type NcTargetChoice,
  requireAiActionsApi,
} from '@dominevo/types'
import { type NcKindBudgets, readNcTargets } from './nc-target-instances.js'

export interface RuleAiActionsDeps extends LazyAiActionsDeps {
  readonly addonId: string
}

/** The ENABLED delivery targets, by instance id. */
async function enabledTargets(
  api: AddonApi,
  logger: IScopedLogger,
): Promise<readonly NcTargetChoice[]> {
  const kinds = await api.notificationOutput.listTargetKinds
    .query({})
    .catch((error: unknown): readonly NcKindBudgets[] => {
      logger.warn(
        'ai-actions: the notification target kinds could not be read, drafting without their budgets',
        {
          meta: { error: error instanceof Error ? error.message : String(error) },
        },
      )
      return []
    })
  const read = await readNcTargets(instanceSourceOverApi(api), kinds)
  return read.targets.filter((t) => t.enabled).map((t) => ({ id: t.id, name: t.name }))
}

export function buildRuleAiActions(deps: RuleAiActionsDeps): IAiActionsProvider {
  const { reader, ports } = lazyAiActionsWiring(deps)
  return buildAiActionsProvider(
    [
      ncRuleDraftAction(deps.addonId, reader, () =>
        enabledTargets(requireAiActionsApi(deps), deps.logger),
      ),
    ],
    ports,
    deps.logger,
  )
}
