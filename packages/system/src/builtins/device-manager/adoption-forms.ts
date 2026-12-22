/**
 * The form an operator picks while adopting (planning#1459). The pick travels in
 * `perCandidate[id].form` and is checked here, against the candidate the integration
 * itself lists, BEFORE anything is adopted: an unknown key, or any key for a candidate
 * whose provider lists no forms, is refused by name. Nothing is stored here: the provider
 * hands the pick to `allocateDeviceId`, so it is on the device's row at its first register.
 */
import { type DiscoveredChildDevice, withContainerForm } from '@dominevo/types'
import type { ProviderContext } from './device-provider-context.js'

/** Every candidate the integration offers, in one page, so a pick is never missed by paging. */
const WHOLE_LIST_PAGE_SIZE = 20_000

export interface AdoptionFormInput {
  readonly addonId: string
  readonly integrationId: string
  readonly childNativeIds: readonly string[]
  readonly filter?: string | undefined
  readonly perCandidate?:
    | Readonly<Record<string, { readonly form?: string | undefined }>>
    | undefined
}

function quoted(ids: readonly string[]): string {
  return ids.map((id) => `"${id}"`).join(', ')
}

export async function refuseUnknownForms(
  pctx: ProviderContext,
  input: AdoptionFormInput,
): Promise<void> {
  const asked = input.childNativeIds.flatMap((id) => {
    const form = input.perCandidate?.[id]?.form
    return form === undefined ? [] : [{ id, form }]
  })
  if (asked.length === 0) return
  const provider = await pctx.host.requireDeviceAdoptionProvider(input.addonId)
  const listed = await provider.listCandidates({
    integrationId: input.integrationId,
    page: 1,
    pageSize: WHOLE_LIST_PAGE_SIZE,
    ...(input.filter !== undefined ? { filter: input.filter } : {}),
  })
  const byId = new Map<string, DiscoveredChildDevice>(
    listed.candidates.map((c) => [c.childNativeId, c]),
  )
  const unknown = asked.filter(({ id }) => !byId.has(id)).map(({ id }) => id)
  if (unknown.length > 0) {
    throw new Error(
      `${input.integrationId} does not offer ${quoted(unknown)}: a form cannot be chosen for a device that is not listed`,
    )
  }
  for (const { id, form } of asked) {
    const candidate = byId.get(id)
    const forms = candidate?.forms ?? []
    if (forms.length === 0) {
      throw new Error(`"${id}" lists no forms: "${form}" cannot be chosen, nothing was adopted`)
    }
    const keys = withContainerForm(forms).map((f) => f.key)
    if (!keys.includes(form)) {
      throw new Error(
        `"${form}" is not a form of "${id}" (${keys.join(', ')}): nothing was adopted`,
      )
    }
  }
}
