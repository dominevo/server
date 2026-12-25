/**
 * An assistant adopts devices a person PICKED (planning#1455): explicit ids, a bounded count,
 * unknown ids refused, already adopted ids skipped, and a source that cannot answer is an error.
 */
import type { DiscoveredChildDevice } from '@dominevo/types'
import { ADOPTION_PICK_LIMIT, AdoptionPickInputSchema, DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { integrationOf, registerAdopted, registryServing, setup } from './device-manager-harness.js'

const ADDON = 'provider-hub'
const INTEGRATION = 'int_1'

class Source {
  listed: DiscoveredChildDevice[] = []
  failList = false
  /** What the source says it holds in total; absent means it answered everything. */
  totalCount: number | undefined = undefined
  readonly adoptCalls: string[][] = []
  /** Puts the adopted device in the hub, as a real provider does. */
  register: (deviceId: number) => Promise<void> = async () => {}
  async listCandidates(): Promise<{
    candidates: DiscoveredChildDevice[]
    totalCount: number
    page: number
    pageSize: number
  }> {
    if (this.failList) throw new Error('integration offline')
    return {
      candidates: this.listed,
      totalCount: this.totalCount ?? this.listed.length,
      page: 1,
      pageSize: 20_000,
    }
  }
  async adopt(input: { childNativeIds: readonly string[] }): Promise<{
    adopted: { childNativeId: string; parentDeviceId: number; accessoryDeviceIds: number[] }[]
  }> {
    this.adoptCalls.push([...input.childNativeIds])
    for (const [i] of input.childNativeIds.entries()) await this.register(300 + i)
    return {
      adopted: input.childNativeIds.map((id, i) => ({
        childNativeId: id,
        parentDeviceId: 300 + i,
        accessoryDeviceIds: [],
      })),
    }
  }
}

function candidate(id: string, adopted = false): DiscoveredChildDevice {
  return {
    childNativeId: id,
    name: `Name of ${id}`,
    type: DeviceType.Sensor,
    status: 'online',
    metadata: {},
    alreadyAdopted: adopted,
    adoptedDeviceId: adopted ? 77 : null,
  }
}

async function world(): Promise<{ h: Awaited<ReturnType<typeof setup>>; source: Source }> {
  const source = new Source()
  const h = await setup({
    capabilityRegistry: registryServing(source),
    integrations: async () => [integrationOf(ADDON, INTEGRATION)],
  })
  source.register = (deviceId) => registerAdopted(h, ADDON, deviceId)
  return { h, source }
}

const pick = (ids: string[]) => ({
  addonId: ADDON,
  integrationId: INTEGRATION,
  childNativeIds: ids,
})

describe('adoptionPreviewPicked', () => {
  it('names each device and flags the one already adopted', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a'), candidate('b', true), candidate('c')]
    const preview = await h.provider.adoptionPreviewPicked(pick(['a', 'b']))
    expect(preview.items.map((i) => [i.childNativeId, i.name, i.status])).toEqual([
      ['a', 'Name of a', 'adoptable'],
      ['b', 'Name of b', 'already-adopted'],
    ])
  })

  it('says the list was cut, not that the id is not offered, when the source holds more than it returned', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a')]
    source.totalCount = 25_000
    const error = await h.provider.adoptionPreviewPicked(pick(['a', 'late'])).then(
      () => null,
      (err: unknown) => err,
    )
    if (!(error instanceof Error)) throw new Error('expected a refusal')
    expect(error.message).toMatch(/cut/)
    expect(error.message).toMatch(/25000/)
    expect(error.message).not.toMatch(/does not offer/)
  })

  it('refuses an id the integration does not offer, naming it', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a')]
    await expect(h.provider.adoptionPreviewPicked(pick(['a', 'ghost']))).rejects.toThrow(/ghost/)
  })

  it('refuses when every picked id is already adopted (no token for nothing)', async () => {
    const { h, source } = await world()
    source.listed = [candidate('b', true)]
    await expect(h.provider.adoptionPreviewPicked(pick(['b']))).rejects.toThrow(/already adopted/i)
  })

  it('an integration that cannot answer is an error, not an empty list', async () => {
    const { h, source } = await world()
    source.failList = true
    await expect(h.provider.adoptionPreviewPicked(pick(['a']))).rejects.toThrow(/offline/)
  })
})

describe('adoptionAdoptPicked', () => {
  it('adopts only the adoptable picked ids and reports the skipped one', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a'), candidate('b', true), candidate('c')]
    const result = await h.provider.adoptionAdoptPicked(pick(['a', 'b']))
    expect(source.adoptCalls).toEqual([['a']])
    expect(result.adopted.map((a) => a.childNativeId)).toEqual(['a'])
    expect(result.alreadyAdopted).toEqual(['b'])
  })

  it('adopts nothing when one picked id is unknown', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a')]
    await expect(h.provider.adoptionAdoptPicked(pick(['a', 'ghost']))).rejects.toThrow(/ghost/)
    expect(source.adoptCalls).toEqual([])
  })

  it('adopts nothing when the integration cannot list its candidates', async () => {
    const { h, source } = await world()
    source.failList = true
    await expect(h.provider.adoptionAdoptPicked(pick(['a']))).rejects.toThrow(/offline/)
    expect(source.adoptCalls).toEqual([])
  })
})

describe('the input bound', () => {
  it('has no "all": an empty list and an oversized list are refused', () => {
    expect(AdoptionPickInputSchema.safeParse(pick([])).success).toBe(false)
    const many = Array.from({ length: ADOPTION_PICK_LIMIT + 1 }, (_, i) => `d${i}`)
    expect(AdoptionPickInputSchema.safeParse(pick(many)).success).toBe(false)
    expect(AdoptionPickInputSchema.safeParse(pick(['a'])).success).toBe(true)
  })
})
