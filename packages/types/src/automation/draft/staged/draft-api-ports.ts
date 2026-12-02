/**
 * The ports of the draft actions, bound to `ctx.api` (#375, #747). Both owner
 * addons use these, so what a draft is written against is read the same way
 * wherever the action is served.
 */
import type { AddonApi } from '../../../generated/addon-api.js'
import type { LlmGenerateBaseInput, LlmGenerateResult } from '../../../capabilities/llm-shared.js'
import type { AiActionsPorts } from './ai-actions-provider.js'
import type { AiProfileFacts } from './ai-availability.js'
import {
  AI_PROFILE_ADDON_ID,
  type DraftSiteReader,
  llmProfileFactsOf,
} from './draft-site-reader.js'

export function draftSiteReaderOver(api: AddonApi): DraftSiteReader {
  return {
    clock: async () => {
      const site = await api.system.getSiteLocation.query()
      return { timeZone: site.timeZone, location: site.location }
    },
    devices: async () => {
      const rows = await api.deviceManager.listAll.query({ projection: 'slim' })
      return rows.map((d) => ({
        id: d.id,
        name: d.name,
        type: d.type,
        role: d.role ?? null,
        room: d.location,
        addonId: d.addonId,
        stableId: d.stableId,
        disabled: d.disabled,
      }))
    },
    bindings: async () => {
      const all = await api.deviceManager.getAllBindings.query({})
      return all.map((b) => ({ deviceId: b.deviceId, capNames: b.entries.map((e) => e.capName) }))
    },
    rooms: async () => (await api.deviceManager.listRooms.query()).map((r) => r.name),
    zones: async (cameraId) => {
      const zones = await api.zones.listZones.query({ deviceId: cameraId })
      return zones.map((z) => ({ id: z.id, name: z.name }))
    },
    actions: async () =>
      (await api.actions.list.query({})).map((a) => ({ id: a.id, name: a.name })),
  }
}

/** The two calls the ports make — all they need of `ctx.api`, so a caller (or a test) supplies only these. */
export interface AiActionsPortsApi {
  readonly integrationInstances: {
    readonly listInstances: {
      readonly query: AddonApi['integrationInstances']['listInstances']['query']
    }
  }
  readonly llm: {
    readonly generate: {
      mutate(input: LlmGenerateBaseInput & { readonly addonId: string }): Promise<LlmGenerateResult>
    }
  }
}

export function aiActionsPortsOver(api: AiActionsPortsApi): AiActionsPorts {
  return {
    profiles: async (): Promise<AiProfileFacts> =>
      llmProfileFactsOf(
        await api.integrationInstances.listInstances.query({ addonId: AI_PROFILE_ADDON_ID }),
      ),
    // `llm` is a collection cap: the call names the provider that owns the profiles,
    // or it fails with "provider not available".
    generate: (input) => api.llm.generate.mutate({ addonId: AI_PROFILE_ADDON_ID, ...input }),
  }
}
