/**
 * The `ai-actions` provider of the Notification Center owner (#747): the
 * notification-rule draft. The LLM call, the profile read and the site read are
 * the shared ports of `@dominevo/types`; only the delivery targets are this
 * addon's own read (`readNcTargets`, the same one the dispatcher uses).
 */
import {
  type AddonApi,
  aiActionsPortsOver,
  buildAiActionsProvider,
  draftSiteReaderOver,
  type IAiActionsProvider,
  type IScopedLogger,
  instanceSourceOverApi,
  ncRuleDraftAction,
  type NcTargetChoice,
} from '@dominevo/types'
import { type NcKindBudgets, readNcTargets } from './nc-target-instances.js'

export interface RuleAiActionsDeps {
  readonly api: () => AddonApi | undefined
  readonly addonId: string
  readonly logger: IScopedLogger
}

function needApi(deps: RuleAiActionsDeps): AddonApi {
  const api = deps.api()
  if (api === undefined) throw new Error('ai-actions: the cluster API is not available yet')
  return api
}

/** The ENABLED delivery targets, by instance id. */
async function enabledTargets(api: AddonApi): Promise<readonly NcTargetChoice[]> {
  const kinds = await api.notificationOutput.listTargetKinds
    .query({})
    .catch((): readonly NcKindBudgets[] => [])
  const read = await readNcTargets(instanceSourceOverApi(api), kinds)
  return read.targets.filter((t) => t.enabled).map((t) => ({ id: t.id, name: t.name }))
}

export function buildRuleAiActions(deps: RuleAiActionsDeps): IAiActionsProvider {
  const reader = {
    clock: () => draftSiteReaderOver(needApi(deps)).clock(),
    devices: () => draftSiteReaderOver(needApi(deps)).devices(),
    bindings: () => draftSiteReaderOver(needApi(deps)).bindings(),
    rooms: () => draftSiteReaderOver(needApi(deps)).rooms(),
    zones: (cameraId: number) => draftSiteReaderOver(needApi(deps)).zones(cameraId),
    actions: () => draftSiteReaderOver(needApi(deps)).actions(),
  }
  const ports = {
    profiles: () => aiActionsPortsOver(needApi(deps)).profiles(),
    generate: async (input: Parameters<ReturnType<typeof aiActionsPortsOver>['generate']>[0]) => {
      const result = await aiActionsPortsOver(needApi(deps)).generate(input)
      if (!result.ok) {
        deps.logger.warn('ai-actions: a draft stage call was refused by the model layer', {
          meta: { consumer: input.consumer, code: result.code },
        })
      }
      return result
    },
  }
  return buildAiActionsProvider(
    [ncRuleDraftAction(deps.addonId, reader, () => enabledTargets(needApi(deps)))],
    ports,
  )
}
