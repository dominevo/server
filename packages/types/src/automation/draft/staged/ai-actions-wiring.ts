/**
 * How an owner addon binds the `ai-actions` ports to its `ctx.api` (#375, #747).
 * Both owners (core-blocks, pipeline-analytics) call this one helper, so the
 * lazy API, the readable "not up yet" failure and the log line on a refused
 * model call are written once.
 *
 * The API is read per call: a draft requested before the cluster API is up
 * fails with a reason, and the profile read that fails answers `unknown` in the
 * listing (D315) — never a crash at boot and never "no profile".
 */
import type { AddonApi } from '../../../generated/addon-api.js'
import type { IScopedLogger } from '../../../interfaces/logging.js'
import type { AiActionsPorts } from './ai-actions-provider.js'
import {
  type AiActionsPortsApi,
  aiActionsPortsOver,
  draftSiteReaderOver,
} from './draft-api-ports.js'
import type { DraftSiteReader } from './draft-site-reader.js'

export interface LazyAiActionsDeps {
  /** The owner's `ctx.api`, read on every call; `undefined` before it is up. */
  readonly api: () => AddonApi | undefined
  readonly logger: IScopedLogger
}

export interface AiActionsWiring {
  readonly reader: DraftSiteReader
  readonly ports: AiActionsPorts
}

export const AI_ACTIONS_API_NOT_READY = 'ai-actions: the cluster API is not available yet'

/** The API, or the readable reason there is none yet. Every port below is `async`, so the throw is a rejection the provider can turn into `unknown`. */
export function requireAiActionsApi(deps: Pick<LazyAiActionsDeps, 'api'>): AddonApi {
  const api = deps.api()
  if (api === undefined) throw new Error(AI_ACTIONS_API_NOT_READY)
  return api
}

/** The ports alone, over only the calls they make. */
export function lazyAiActionsPorts(deps: {
  readonly api: () => AiActionsPortsApi | undefined
  readonly logger: IScopedLogger
}): AiActionsPorts {
  const need = (): AiActionsPortsApi => {
    const api = deps.api()
    if (api === undefined) throw new Error(AI_ACTIONS_API_NOT_READY)
    return api
  }
  return {
    profiles: async () => aiActionsPortsOver(need()).profiles(),
    generate: async (input) => {
      const result = await aiActionsPortsOver(need()).generate(input)
      if (!result.ok) {
        deps.logger.warn('ai-actions: a draft stage call was refused by the model layer', {
          meta: { consumer: input.consumer, code: result.code },
        })
      }
      return result
    },
  }
}

export function lazyAiActionsWiring(deps: LazyAiActionsDeps): AiActionsWiring {
  const reader: DraftSiteReader = {
    clock: async () => draftSiteReaderOver(requireAiActionsApi(deps)).clock(),
    devices: async () => draftSiteReaderOver(requireAiActionsApi(deps)).devices(),
    bindings: async () => draftSiteReaderOver(requireAiActionsApi(deps)).bindings(),
    rooms: async () => draftSiteReaderOver(requireAiActionsApi(deps)).rooms(),
    zones: async (cameraId) => draftSiteReaderOver(requireAiActionsApi(deps)).zones(cameraId),
    actions: async () => draftSiteReaderOver(requireAiActionsApi(deps)).actions(),
  }
  return { reader, ports: lazyAiActionsPorts(deps) }
}
