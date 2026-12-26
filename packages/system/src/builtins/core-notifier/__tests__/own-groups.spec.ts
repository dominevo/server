/**
 * The person check and the strict input of a person's own groups, without a router in front: every
 * shape of caller the hub can stamp, and what the router lets through. The rest of the rules run over
 * the real door in `own-notification-groups.router.spec.ts` of the server.
 */
import type {
  CapCaller,
  IIntegrationInstancesProvider,
  IntegrationInstance,
  IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { createOwnGroups } from '../own-groups.js'
import { ownCallLimits, registeredInstancesDoor } from '../own-person.js'

const logger: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

const row = (id: string, formValues: Record<string, unknown>): IntegrationInstance => ({
  id,
  name: id,
  kind: 'group',
  configured: true,
  formValues,
})

/** A door that filters nothing: what is left out was left out by the methods. */
function make(rows: IntegrationInstance[] = []) {
  const calls: string[] = []
  const clock = { now: 0 }
  const callers: unknown[] = []
  const did =
    <T>(name: string, answer: T) =>
    async (input?: object): Promise<T> => {
      calls.push(name)
      callers.push(Reflect.get(input ?? {}, 'caller'))
      return answer
    }
  const door: IIntegrationInstancesProvider = {
    describe: async () => ({
      role: 'services',
      instanceMode: 'multiple',
      kind: 'target',
      canTest: false,
      kinds: [],
    }),
    instanceFormSchema: async () => ({ sections: [] }),
    listInstances: did('list', rows),
    getInstance: did('get', null),
    createInstance: did('create', { id: 'g-1' }),
    updateInstance: did('update', { ok: true as const }),
    setInstanceEnabled: did('switch', { ok: true as const }),
    deleteInstance: did('delete', { ok: true as const }),
  }
  const provider = createOwnGroups({
    groups: { getById: async () => null },
    door: () => door,
    limits: ownCallLimits(),
    now: () => clock.now,
    logger,
  })
  return { provider, calls, callers, clock }
}

const ANN: CapCaller = { userId: 'ann', isAdmin: false, features: [] }
const ROOT: CapCaller = { userId: 'root', isAdmin: true, interactive: true }

describe('who has groups of their own', () => {
  it.each<readonly [string, CapCaller]>([
    ['a caller with no id', { ...ANN, userId: '' }],
    ['a token of a person', { userId: 'ann', isAdmin: false }],
    ['a token of an administrator, whatever it may do', { userId: 'root', isAdmin: true }],
    ['a token on the message route', { ...ROOT, viaToken: true }],
    ['a device credential of a person', { userId: 'ann', isAdmin: false, deviceBinding: 7 }],
    ['a device credential of an administrator', { ...ROOT, deviceBinding: 7 }],
    ['a share link of an administrator', { ...ROOT, shareView: true }],
  ])('%s is refused by every method', async (_who, caller) => {
    const { provider, calls } = make()
    await expect(provider.listOwn({ caller })).rejects.toThrow('forbidden')
    await expect(provider.createOwn({ name: 'x', settings: {}, caller })).rejects.toThrow(
      'forbidden',
    )
    await expect(provider.updateOwn({ groupId: 'g', settings: {}, caller })).rejects.toThrow(
      'forbidden',
    )
    await expect(provider.deleteOwn({ groupId: 'g', caller })).rejects.toThrow('forbidden')
    expect(calls).toEqual([])
  })

  it('an administrator acts as the person they are, not as an administrator', async () => {
    const { provider, callers } = make()
    await provider.listOwn({ caller: ROOT })
    await provider.createOwn({ name: 'x', settings: {}, caller: ROOT })
    expect(callers).toEqual([
      { userId: 'root', isAdmin: false },
      { userId: 'root', isAdmin: false },
    ])
  })
})

describe('the list', () => {
  it('leaves out a row the door should not have served, and rows it cannot read', async () => {
    const mine = { ownerUserId: 'ann', personal: true }
    const { provider } = make([
      row('mine', { ...mine, members: [{ targetId: 'a' }, { wrong: true }] }),
      row('bobs', { ownerUserId: 'bob', personal: true }),
      row('nobodys', {}),
      // Made as an administrator, before the person stopped being one: other people's notifiers are in it.
      row('house', { ownerUserId: 'ann', members: [{ targetId: 'bob-phone' }] }),
    ])
    const { groups } = await provider.listOwn({ caller: ANN })
    expect(groups).toEqual([
      {
        id: 'mine',
        name: 'mine',
        enabled: true,
        glyph: null,
        color: null,
        image: null,
        members: [{ targetId: 'a' }],
      },
    ])
  })
})

describe('how often a person may ask', () => {
  it('stops one person after a burst of writes, and lets them on after a while', async () => {
    const { provider, calls, clock } = make()
    const create = (caller: CapCaller) => provider.createOwn({ name: 'x', settings: {}, caller })
    const answers = await Promise.allSettled(Array.from({ length: 40 }, () => create(ANN)))
    const accepted = answers.filter((answer) => answer.status === 'fulfilled').length
    expect(accepted).toBeLessThan(40)
    expect(calls).toHaveLength(accepted)
    for (const refused of [
      create(ANN),
      provider.updateOwn({ groupId: 'g', settings: {}, caller: ANN }),
      provider.deleteOwn({ groupId: 'g', caller: ANN }),
    ]) {
      await expect(refused).rejects.toMatchObject({ i18nCode: 'notification-group.rate-limited' })
    }
    // Neither somebody else nor the page that shows the groups waits for it.
    await create({ ...ANN, userId: 'bob' })
    await provider.listOwn({ caller: ANN })
    clock.now += 60_000
    await create(ANN)
  })

  it('stops a flood of reads', async () => {
    const { provider } = make()
    const answers = await Promise.allSettled(
      Array.from({ length: 200 }, () => provider.listOwn({ caller: ANN })),
    )
    expect(answers.filter((answer) => answer.status === 'rejected').length).toBeGreaterThan(0)
    expect(answers.filter((answer) => answer.status === 'fulfilled').length).toBeGreaterThan(30)
  })
})

describe('the registered door', () => {
  it('is asked of the hub by name, and its absence is said', () => {
    expect(() => registeredInstancesDoor(undefined, 'core-notifier')).toThrow('not ready')
    expect(() =>
      registeredInstancesDoor({ getProviderByAddon: () => null }, 'core-notifier'),
    ).toThrow('not ready')
  })
})
