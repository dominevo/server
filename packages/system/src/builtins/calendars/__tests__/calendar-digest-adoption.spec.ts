/** The calendars' side of the digest hand-over (planning#1452): taken over once, or refused. */
import { CALENDAR_DIGEST_ADOPTION_CALLER, type CalendarDigestAdoptInput } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createDigestAdoption } from '../digest/digest-adoption.js'
import {
  CONFIG,
  digestBodyRow,
  digestWorld,
  MIN,
  sentTo,
  W0,
  type DigestWorld,
} from './support/digest-world.js'

const OLD: CalendarDigestAdoptInput = {
  id: 'r1',
  name: 'Morning',
  enabled: true,
  ownerUserId: 'ann',
  config: { ...CONFIG },
  createdAt: 10,
  updatedAt: 20,
  generatedAt: W0,
}

function adoption(w: DigestWorld) {
  const provider = createDigestAdoption({
    store: w.store,
    users: async () => {
      if (w.failUsers) throw new Error('users are down')
      return w.users
    },
    targets: async () => {
      if (w.failTargets) throw new Error('targets are down')
      return { targets: [...w.targets], unreadable: [] }
    },
    logger: w.logger,
    now: () => w.now,
  })
  const stamped = (rule: CalendarDigestAdoptInput) =>
    provider.adopt(Object.assign({ ...rule }, { callerAddonId: CALENDAR_DIGEST_ADOPTION_CALLER }))
  return { provider, stamped }
}

describe('taking a digest over', () => {
  it('keeps the id, the times and the last window, and does not send that window again', async () => {
    const w = await digestWorld()
    expect(await adoption(w).stamped(OLD)).toEqual({ status: 'adopted' })
    expect(await w.store.get('r1')).toMatchObject({
      name: 'Morning',
      ownerUserId: 'ann',
      config: CONFIG,
      generatedAt: W0,
      createdAt: 10,
      updatedAt: 20,
    })
    await w.producer().tick()
    expect(w.raised).toHaveLength(0)
  })

  it('a window sent to some targets goes on with the others', async () => {
    const w = await digestWorld()
    await adoption(w).stamped({
      ...OLD,
      config: { ...CONFIG, targetIds: ['phone', 'chat'] },
      generatedAt: undefined,
      settled: { windowEndMs: W0, targetIds: ['phone'] },
    })
    await w.producer().tick()
    expect(sentTo(w)).toEqual(['chat'])
  })

  it('asked again it changes nothing, not even an edit or a deletion made since', async () => {
    const w = await digestWorld()
    const { stamped } = adoption(w)
    await stamped(OLD)
    await w.store.update('r1', (r) => ({ ...r, name: 'Renamed', rev: 2 }))
    expect(await stamped(OLD)).toEqual({ status: 'already' })
    expect((await w.store.get('r1'))?.name).toBe('Renamed')
    await w.store.remove('r1', w.now)
    expect(await stamped(OLD)).toEqual({ status: 'already' })
    expect(await w.store.get('r1')).toBeNull()
    w.now += MIN
    await w.producer().tick()
    expect(w.raised).toHaveLength(0)
  })

  it('a rule taken over is "already", never "refused", when people cannot be read', async () => {
    // "Refused" would set the notification centre sending it again, next to this side.
    const w = await digestWorld()
    const { stamped } = adoption(w)
    await stamped(OLD)
    w.failUsers = true
    expect(await stamped(OLD)).toEqual({ status: 'already' })
  })

  it('a second call waits for the first, which may still store the rule', async () => {
    const w = await digestWorld()
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    const provider = createDigestAdoption({
      store: w.store,
      users: async () => {
        calls += 1
        if (calls > 1) throw new Error('users are down')
        await held
        return w.users
      },
      targets: async () => ({ targets: [...w.targets], unreadable: [] }),
      logger: w.logger,
      now: () => w.now,
    })
    const ask = () =>
      provider.adopt(Object.assign({ ...OLD }, { callerAddonId: CALENDAR_DIGEST_ADOPTION_CALLER }))
    const first = ask()
    const second = ask()
    await new Promise((resolve) => setTimeout(resolve, 5))
    release()
    expect(await first).toEqual({ status: 'adopted' })
    expect(await second).toEqual({ status: 'already' })
  })

  it('the store never writes over an id something was stored under', async () => {
    const w = await digestWorld()
    await w.store.create('r1', digestBodyRow({ name: 'First' }))
    expect(await w.store.create('r1', digestBodyRow({ name: 'Second' }))).toBeNull()
    expect((await w.store.get('r1'))?.name).toBe('First')
  })

  it('only the notification centre may ask', async () => {
    const w = await digestWorld()
    const { provider } = adoption(w)
    await expect(provider.adopt(OLD)).rejects.toThrow('only the notification centre')
    await expect(
      provider.adopt(Object.assign({ ...OLD }, { callerAddonId: 'other' })),
    ).rejects.toThrow('only the notification centre')
    expect((await w.store.list()).rules).toEqual([])
  })
})

describe('refused, and then nothing is stored', () => {
  it.each<[string, Partial<CalendarDigestAdoptInput>]>([
    ['settings that do not fit', { config: { ...CONFIG, horizonDays: 0 } }],
    [
      'a schedule by season',
      {
        config: {
          ...CONFIG,
          schedule: { ...CONFIG.schedule, modes: { season: 'summer' as const } },
        },
      },
    ],
    ['an owner who does not exist', { ownerUserId: 'gone' }],
    ["another person's target", { config: { ...CONFIG, targetIds: ['bobs'] } }],
  ])('%s', async (_what, patch) => {
    const w = await digestWorld()
    const answer = await adoption(w).stamped({ ...OLD, ...patch })
    expect(answer.status).toBe('refused')
    expect(answer.reason).toBeTruthy()
    expect(await w.store.row('r1')).toBeNull()
  })

  it("an administrator's digest to another person's target is taken over", async () => {
    const w = await digestWorld()
    const answer = await adoption(w).stamped({
      ...OLD,
      ownerUserId: 'root',
      config: { ...CONFIG, targetIds: ['bobs'] },
    })
    expect(answer.status).toBe('adopted')
  })

  it.each(['failUsers', 'failTargets'] as const)('%s: refused, not guessed', async (flag) => {
    const w = await digestWorld()
    w[flag] = true
    expect((await adoption(w).stamped(OLD)).status).toBe('refused')
    expect(await w.store.row('r1')).toBeNull()
  })

  it('a row that cannot be read is refused by name, so the rule goes on being sent', async () => {
    const w = await digestWorld()
    await w.corrupt('digest-rules', 'r1')
    const answer = await adoption(w).stamped(OLD)
    expect(answer.status).toBe('refused')
    expect(answer.reason).toContain('r1')
    expect(w.logger.lines.join('\n')).toContain('not taken over')
  })
})
