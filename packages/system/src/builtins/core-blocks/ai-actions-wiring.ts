/**
 * The `ai-actions` provider of core-blocks (#375): the automation draft. The
 * hub-wide pieces (the LLM call, the profile read, the site read) are the
 * shared ports of `@dominevo/types`, bound lazily to `ctx.api` so a call made
 * before the cluster API is up fails with a reason, not a crash at boot.
 */
import {
  type AddonApi,
  type AiActionsPorts,
  aiActionsPortsOver,
  automationDraftAction,
  buildAiActionsProvider,
  type DraftSiteReader,
  draftSiteReaderOver,
  type IAiActionsProvider,
  type IScopedLogger,
} from '@dominevo/types'

export interface AiActionsWiringDeps {
  readonly api: () => AddonApi | undefined
  readonly addonId: string
  readonly logger: IScopedLogger
}

function needApi(deps: AiActionsWiringDeps): AddonApi {
  const api = deps.api()
  if (api === undefined) throw new Error('ai-actions: the cluster API is not available yet')
  return api
}

export function buildAutomationAiActions(deps: AiActionsWiringDeps): IAiActionsProvider {
  const reader: DraftSiteReader = {
    clock: () => draftSiteReaderOver(needApi(deps)).clock(),
    devices: () => draftSiteReaderOver(needApi(deps)).devices(),
    bindings: () => draftSiteReaderOver(needApi(deps)).bindings(),
    rooms: () => draftSiteReaderOver(needApi(deps)).rooms(),
    zones: (cameraId) => draftSiteReaderOver(needApi(deps)).zones(cameraId),
    actions: () => draftSiteReaderOver(needApi(deps)).actions(),
  }
  const ports: AiActionsPorts = {
    profiles: () => aiActionsPortsOver(needApi(deps)).profiles(),
    generate: async (input) => {
      const result = await aiActionsPortsOver(needApi(deps)).generate(input)
      if (!result.ok) {
        deps.logger.warn('ai-actions: a draft stage call was refused by the model layer', {
          meta: { consumer: input.consumer, code: result.code },
        })
      }
      return result
    },
  }
  return buildAiActionsProvider([automationDraftAction(deps.addonId, reader)], ports)
}
