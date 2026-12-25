/**
 * The form an operator picks while adopting (planning#1459): refused by name before anything is
 * adopted, and kept on the device's row from its allocation, so its FIRST register declares it.
 */
import type { ContainerFoldDeclaration, DiscoveredChildDevice } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  asDevice,
  FakeDevice,
  type Harness,
  integrationOf,
  registerAdopted,
  registryServing,
  setup,
} from './device-manager-harness.js'

const ADDON = 'provider-hub'
const INTEGRATION = 'int_1'

class Source {
  listed: DiscoveredChildDevice[] = []
  readonly adoptCalls: string[][] = []
  /** Puts the adopted device in the hub, as a real provider does. */
  register: (deviceId: number) => Promise<void> = async () => {}
  async listCandidates(): Promise<{
    candidates: DiscoveredChildDevice[]
    totalCount: number
    page: number
    pageSize: number
  }> {
    return { candidates: this.listed, totalCount: this.listed.length, page: 1, pageSize: 20_000 }
  }
  async adopt(input: { childNativeIds: readonly string[] }) {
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

function candidate(id: string, withForms: boolean): DiscoveredChildDevice {
  return {
    childNativeId: id,
    name: `Name of ${id}`,
    type: DeviceType.Container,
    status: 'online',
    metadata: {},
    alreadyAdopted: false,
    adoptedDeviceId: null,
    ...(withForms
      ? {
          forms: [{ key: 'ep1', type: DeviceType.Lock, label: 'Lock' }],
          automaticForm: 'container',
        }
      : {}),
  }
}

async function world(): Promise<{ h: Harness; source: Source }> {
  const source = new Source()
  const h = await setup({
    capabilityRegistry: registryServing(source),
    integrations: async () => [integrationOf(ADDON, INTEGRATION)],
  })
  source.register = (deviceId) => registerAdopted(h, ADDON, deviceId)
  return { h, source }
}

const adopt = (ids: string[], form?: string) => ({
  addonId: ADDON,
  integrationId: INTEGRATION,
  childNativeIds: ids,
  ...(form === undefined
    ? {}
    : { perCandidate: Object.fromEntries(ids.map((id) => [id, { form }])) }),
})

const refusal = async (run: () => Promise<unknown>): Promise<string> => {
  const error = await run().then(
    () => null,
    (err: unknown) => err,
  )
  if (!(error instanceof Error)) throw new Error('expected a refusal')
  return error.message
}

describe('adopting in a chosen form', () => {
  it('refuses a form the candidate does not list, by name, before anything is adopted', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a', true)]
    const message = await refusal(() => h.provider.adoptionAdopt(adopt(['a'], 'nope')))
    expect(message).toContain('"nope"')
    expect(message).toContain('"a"')
    expect(source.adoptCalls).toEqual([])
  })

  it('refuses any form for a candidate whose provider lists none', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a', false)]
    const message = await refusal(() => h.provider.adoptionAdopt(adopt(['a'], 'container')))
    expect(message).toContain('lists no forms')
    expect(source.adoptCalls).toEqual([])
  })

  it('refuses a candidate the integration does not offer', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a', true)]
    const message = await refusal(() => h.provider.adoptionAdopt(adopt(['ghost'], 'ep1')))
    expect(message).toContain('"ghost"')
    expect(source.adoptCalls).toEqual([])
  })

  it('a job is refused the same way before it starts', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a', true)]
    const message = await refusal(() =>
      h.provider.adoptionStartJob({
        ...adopt(['a'], 'nope'),
        caller: { userId: 'alice', isAdmin: true },
      }),
    )
    expect(message).toContain('"nope"')
    expect(source.adoptCalls).toEqual([])
  })

  it('adopts when the form is listed, or is the container form', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a', true), candidate('b', true)]
    await h.provider.adoptionAdopt(adopt(['a'], 'ep1'))
    await h.provider.adoptionAdopt(adopt(['b'], 'container'))
    expect(source.adoptCalls).toEqual([['a'], ['b']])
  })

  it('with no form, nothing is asked of the candidate list and the adoption is as before', async () => {
    const { h, source } = await world()
    source.listed = [candidate('a', false)]
    await h.provider.adoptionAdopt(adopt(['a']))
    expect(source.adoptCalls).toEqual([['a']])
  })
})

describe('the pick reaches the first register', () => {
  const FORMS = {
    forms: [{ key: 'ep1', type: DeviceType.Lock, label: 'Lock' }],
    automatic: 'container',
  }
  const FOLD: ContainerFoldDeclaration = { type: DeviceType.Lock, primaryChildKey: 'ep1' }

  it('a device allocated with a pick carries it before it registers', async () => {
    const h = await setup()
    const dev = new FakeDevice('node-1')
    dev.type = 'container'
    h.registry.register(ADDON, asDevice(dev))
    const { id } = await h.provider.allocateDeviceId({
      addonId: ADDON,
      stableId: 'node-1',
      formChoice: 'ep1',
    })
    expect((await h.provider.loadMeta({ deviceId: id }))?.formChoice).toBe('ep1')
  })

  it('an allocation that finds the device already there leaves its pick alone', async () => {
    const h = await setup()
    const dev = new FakeDevice('node-1')
    h.registry.register(ADDON, asDevice(dev))
    const { id } = await h.provider.allocateDeviceId({
      addonId: ADDON,
      stableId: 'node-1',
      formChoice: 'ep1',
    })
    await h.provider.allocateDeviceId({
      addonId: ADDON,
      stableId: 'node-1',
      formChoice: 'container',
    })
    expect((await h.provider.loadMeta({ deviceId: id }))?.formChoice).toBe('ep1')
  })

  it('a first register that declares the picked fold applies it at once: the child is never built', async () => {
    const h = await setup()
    const dev = new FakeDevice('node-1')
    dev.type = 'container'
    h.registry.register(ADDON, asDevice(dev))
    const { id } = await h.provider.allocateDeviceId({
      addonId: ADDON,
      stableId: 'node-1',
      formChoice: 'ep1',
    })
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1',
      id,
      type: 'container',
      name: 'Node',
      parentDeviceId: null,
      config: {},
      forms: FORMS,
      fold: FOLD,
    })
    const meta = await h.provider.loadMeta({ deviceId: id })
    expect(meta?.fold?.appliedAt).toEqual(expect.any(Number))
    expect(meta?.foldedChildKeys).toEqual(['ep1'])
    expect(meta?.formChoice).toBe('ep1')
  })
})
