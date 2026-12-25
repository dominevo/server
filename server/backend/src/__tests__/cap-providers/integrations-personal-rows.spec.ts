/**
 * `integrations.get` / `listByAddon` answer registry rows, and a personal notification target has one
 * (planning#1615). A signed-in person never reaches them (the methods are for administrators), but a
 * narrowed credential with a `system` or an `integrations` grant does. Through the REAL app router, so
 * the scope matcher and the identity handed to the provider are the ones the hub uses.
 */
import {
  type CredentialScope,
  type IIntegrationInstancesProvider,
  type Integration,
  type IntegrationInstanceDescription,
  type IScopedLogger,
  SERVICE_INSTANCE_INFO_KEY,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildAppRouter, type RouterServices } from '../../api/trpc/trpc.router'
import { deferInstanceLifecycle } from '../../core/addon/instance-lifecycle'
import { makeCtx } from '../cap-routers/harness'

const log: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => log,
  withTags: () => log,
}

function row(id: string, addonId: string, service: boolean): Integration {
  return {
    id,
    addonId,
    name: `name of ${id}`,
    enabled: true,
    info: service ? { [SERVICE_INSTANCE_INFO_KEY]: true } : {},
    createdAt: 1,
    updatedAt: 1,
  }
}

const ROWS: readonly Integration[] = [
  row('t-ben', 'notifiers', true),
  row('broker-1', 'mqtt-broker', true),
  row('t-silent', 'silent', true),
  row('int_1', 'cameras', false),
]

/** The holder as the hub registers it: the wrap keeps what it described. */
async function holder(
  addonId: string,
  described: Pick<IntegrationInstanceDescription, 'userScoped'> | null,
): Promise<IIntegrationInstancesProvider> {
  const wrapped = deferInstanceLifecycle(() => null, log)(addonId, {
    describe: async () => {
      if (described === null) throw new Error('not up yet')
      return {
        role: 'services',
        instanceMode: 'multiple',
        kind: 'x',
        canTest: false,
        kinds: [],
        ...described,
      }
    },
    instanceFormSchema: async () => ({ sections: [] }),
    listInstances: async () => [],
    getInstance: async () => null,
    createInstance: async () => ({ id: 'x' }),
    updateInstance: async () => ({ ok: true }),
    setInstanceEnabled: async () => ({ ok: true }),
    deleteInstance: async () => ({ ok: true }),
  })
  await wrapped.describe().catch(() => undefined)
  return wrapped
}

async function router() {
  const providers = new Map<string, IIntegrationInstancesProvider>([
    ['notifiers', await holder('notifiers', { userScoped: true })],
    ['mqtt-broker', await holder('mqtt-broker', {})],
    ['silent', await holder('silent', null)],
  ])
  const addonRegistry = {
    getIntegrationRegistry: () => ({
      listIntegrations: async () => ROWS,
      getIntegration: async (id: string) => ROWS.find((r) => r.id === id) ?? null,
    }),
    listAddons: () => [],
    getCapabilityRegistry: () => ({
      getProviderByAddon: (_cap: string, addonId: string) => providers.get(addonId) ?? null,
    }),
  }
  // Documented test boundary: the builders only store the other services, never call them here.
  const inert: unknown = new Proxy(function inertTarget() {}, {
    get: (_t, prop) => (prop === 'then' || typeof prop === 'symbol' ? undefined : inert),
    apply: () => inert,
  })
  const orInert = (known: object): unknown =>
    new Proxy(known, {
      get: (target, prop) => (prop in target ? Reflect.get(target, prop) : inert),
    })
  const services = orInert({
    configService: { get: () => 'x' },
    addonRegistry: orInert(addonRegistry),
  })
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- see above
  return buildAppRouter(services as RouterServices)
}

const SYSTEM_VIEW: readonly CredentialScope[] = [
  { type: 'category', target: 'system', access: ['view'] },
]
const INTEGRATIONS_VIEW: readonly CredentialScope[] = [
  { type: 'capability', target: 'integrations', access: ['view'] },
]
const ADMIN: readonly CredentialScope[] = ['*']

async function callerWith(scopes: readonly CredentialScope[], isAdmin: boolean) {
  const user = { id: 'anna', isAdmin, interactive: false, scopes: [...scopes] }
  return (await router()).createCaller(makeCtx(isAdmin ? 'admin' : 'user', user)).integrations
}

describe('personal instance rows in the integrations registry', () => {
  it.each([
    ['a system grant', SYSTEM_VIEW],
    ['an integrations grant', INTEGRATIONS_VIEW],
  ])('a credential with %s gets no personal row, by id or by addon', async (_name, scopes) => {
    const integrations = await callerWith(scopes, false)
    expect(await integrations.listByAddon({ addonId: 'notifiers' })).toEqual([])
    await expect(integrations.get({ id: 't-ben' })).rejects.toThrow('Integration "t-ben" not found')
    await expect(integrations.get({ id: 't-nobody' })).rejects.toThrow(
      'Integration "t-nobody" not found',
    )
  })

  it('a holder that has not said whose rows it keeps is treated as personal', async () => {
    const integrations = await callerWith(SYSTEM_VIEW, false)
    expect(await integrations.listByAddon({ addonId: 'silent' })).toEqual([])
    await expect(integrations.get({ id: 't-silent' })).rejects.toThrow('not found')
  })

  it('the same credential still reads every other row', async () => {
    const integrations = await callerWith(SYSTEM_VIEW, false)
    expect((await integrations.listByAddon({ addonId: 'mqtt-broker' })).map((r) => r.id)).toEqual([
      'broker-1',
    ])
    expect((await integrations.get({ id: 'broker-1' })).id).toBe('broker-1')
    expect((await integrations.get({ id: 'int_1' })).id).toBe('int_1')
  })

  it('an administrator reads all of them', async () => {
    const integrations = await callerWith(ADMIN, true)
    expect((await integrations.listByAddon({ addonId: 'notifiers' })).map((r) => r.id)).toEqual([
      't-ben',
    ])
    expect((await integrations.get({ id: 't-silent' })).id).toBe('t-silent')
  })

  it("a signed-in person's session is refused before the registry is read", async () => {
    const user = {
      id: 'anna',
      isAdmin: false,
      interactive: true,
      scopes: [{ type: 'grants' as const, items: [{ kind: 'all-devices' as const }] }],
    }
    const { integrations } = (await router()).createCaller(makeCtx('user', user))
    await expect(integrations.get({ id: 't-ben' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(integrations.listByAddon({ addonId: 'notifiers' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })
})
