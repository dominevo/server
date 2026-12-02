/**
 * The `ai-actions` provider of core-blocks (#375): the automation draft. The
 * ports are the shared lazy wiring of `@dominevo/types`.
 */
import {
  automationDraftAction,
  buildAiActionsProvider,
  type IAiActionsProvider,
  type LazyAiActionsDeps,
  lazyAiActionsWiring,
} from '@dominevo/types'

export interface AiActionsWiringDeps extends LazyAiActionsDeps {
  readonly addonId: string
}

export function buildAutomationAiActions(deps: AiActionsWiringDeps): IAiActionsProvider {
  const { reader, ports } = lazyAiActionsWiring(deps)
  return buildAiActionsProvider([automationDraftAction(deps.addonId, reader)], ports, deps.logger)
}
