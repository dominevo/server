/**
 * Adoption by explicit pick (planning#1455): the narrow door an assistant uses. It resolves the
 * picked ids against the integration's own candidate list, so an id the source does not offer is
 * refused by name, an adopted one is skipped, and a source that cannot answer is an error — never
 * an empty list that reads as "nothing to adopt".
 */
import type {
  AdoptionPickInput,
  DiscoveredChildDevice,
  IDeviceManagerProvider,
} from '@dominevo/types'
import type { ProviderContext } from './device-provider-context.js'
import { adoptionAdopt } from './device-queries.js'

type PickPreview = Awaited<ReturnType<IDeviceManagerProvider['adoptionPreviewPicked']>>
type PickResult = Awaited<ReturnType<IDeviceManagerProvider['adoptionAdoptPicked']>>

/** Every candidate the integration offers: the whole list in one page, so a pick is never missed by paging. */
const WHOLE_LIST_PAGE_SIZE = 20_000

function uniqueIds(ids: readonly string[]): readonly string[] {
  return [...new Set(ids)]
}

async function resolvePicked(
  pctx: ProviderContext,
  input: AdoptionPickInput,
): Promise<{ readonly picked: readonly DiscoveredChildDevice[] }> {
  const provider = await pctx.host.requireDeviceAdoptionProvider(input.addonId)
  const listed = await provider.listCandidates({
    integrationId: input.integrationId,
    page: 1,
    pageSize: WHOLE_LIST_PAGE_SIZE,
    ...(input.filter !== undefined ? { filter: input.filter } : {}),
  })
  const byId = new Map(listed.candidates.map((c) => [c.childNativeId, c]))
  const ids = uniqueIds(input.childNativeIds)
  const unknown = ids.filter((id) => !byId.has(id))
  if (unknown.length > 0 && listed.totalCount > listed.candidates.length) {
    throw new Error(
      `the candidate list of ${input.integrationId} was cut: it holds ${listed.totalCount} and ${listed.candidates.length} were read, so ${unknown.map((id) => `"${id}"`).join(', ')} may exist but cannot be checked; narrow the list with a filter`,
    )
  }
  if (unknown.length > 0) {
    throw new Error(
      `${input.integrationId} does not offer ${unknown.map((id) => `"${id}"`).join(', ')}: list the candidates and pick from them`,
    )
  }
  const picked: DiscoveredChildDevice[] = []
  for (const id of ids) {
    const candidate = byId.get(id)
    if (candidate !== undefined) picked.push(candidate)
  }
  return { picked }
}

export async function adoptionPreviewPicked(
  pctx: ProviderContext,
  input: AdoptionPickInput,
): Promise<PickPreview> {
  const { picked } = await resolvePicked(pctx, input)
  if (picked.every((c) => c.alreadyAdopted)) {
    throw new Error('every picked device is already adopted: nothing to adopt')
  }
  return {
    integrationId: input.integrationId,
    items: picked.map((c) => ({
      childNativeId: c.childNativeId,
      name: c.name,
      type: c.type,
      status: c.alreadyAdopted ? 'already-adopted' : 'adoptable',
      deviceId: c.adoptedDeviceId,
    })),
  }
}

export async function adoptionAdoptPicked(
  pctx: ProviderContext,
  input: AdoptionPickInput,
): Promise<PickResult> {
  const { picked } = await resolvePicked(pctx, input)
  const alreadyAdopted = picked.filter((c) => c.alreadyAdopted).map((c) => c.childNativeId)
  const toAdopt = picked.filter((c) => !c.alreadyAdopted).map((c) => c.childNativeId)
  if (toAdopt.length === 0) return { adopted: [], alreadyAdopted }
  const result = await adoptionAdopt(pctx, {
    addonId: input.addonId,
    integrationId: input.integrationId,
    childNativeIds: toAdopt,
    ...(input.filter !== undefined ? { filter: input.filter } : {}),
  })
  return { adopted: result.adopted, alreadyAdopted }
}
