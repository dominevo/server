/**
 * A default that names a profile nobody can use (planning#1565): `getDefaults` says so with the
 * reason, `setDefault` refuses it, and administrators get ONE alert the first time a caller goes
 * unanswered because of it, again only after a repair and a new break.
 */
import {
  type Alert,
  beginHydration,
  clearInstanceSwitches,
  isHydrationPending,
  recordInstanceSwitch,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type AlertsPort, DefaultWatch } from '../default-watch.js'
import { DefaultsStore } from '../defaults-store.js'
import { createLlmInstances } from '../instances.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import { NO_ACCOUNTS } from './support/accounts.js'
import { type FakeRecords, makeAiRecords } from './support/fake-records.js'
import { createTestLogger, type TestLoggerHandle } from './support/logger.js'
import { makeProfile } from './support/profile.js'
import { putProfile } from './support/put-profile.js'

interface World {
  readonly records: FakeRecords
  readonly store: ProfileStore
  readonly defaults: DefaultsStore
  readonly emitted: Alert[]
  readonly closed: string[]
  readonly log: TestLoggerHandle
  readonly watch: DefaultWatch
  readonly parts: ReturnType<typeof buildLlmProvider>
  readonly instances: ReturnType<typeof createLlmInstances>
  readonly ask: (consumer?: string) => Promise<string>
}

async function world(
  over: { readonly records?: FakeRecords; readonly alerts?: AlertsPort } = {},
): Promise<World> {
  const fake = over.records ?? (await makeAiRecords())
  const store = ProfileStore.of(fake.records)
  const defaults = DefaultsStore.of(fake.records)
  const emitted: Alert[] = []
  const closed: string[] = []
  const log = createTestLogger()
  const watch = DefaultWatch.of(fake.records, {
    store,
    defaults,
    logger: log.logger,
    now: () => 1_000,
    hydrating: () => isHydrationPending('ai'),
    alerts: over.alerts ?? {
      emit: async (alert) => void emitted.push(alert),
      complete: async (id) => void closed.push(id),
    },
  })
  const parts = buildLlmProvider({
    accounts: NO_ACCOUNTS,
    store,
    defaults,
    watch,
    usage: { record: async () => {}, rollup: async () => [] },
    client: {
      supports: () => true,
      generate: async () => ({
        ok: true,
        text: 'x',
        model: 'm',
        usage: { inputTokens: 1, outputTokens: 1 },
        truncated: false,
        latencyMs: 1,
      }),
      openStream: async () => ({ kind: 'unsupported' }),
    },
  })
  const instances = createLlmInstances({
    store,
    profiles: parts.profiles,
    records: fake.records,
    watch,
  })
  return {
    records: fake,
    store,
    defaults,
    emitted,
    closed,
    log,
    watch,
    parts,
    instances,
    ask: async (consumer = 'some-feature') => {
      const result = await parts.provider.generate({ consumer, prompt: 'q' })
      await watch.settled()
      return result.ok ? 'answered' : result.code
    },
  }
}

const LAN = { baseUrl: 'http://llm.lan:1234/v1' }

beforeEach(() => clearInstanceSwitches())
afterEach(() => clearInstanceSwitches())

describe('getDefaults says why a default does not work', () => {
  it('missing, disabled, not served, without a model, without vision; a good one has no problem', async () => {
    const w = await world()
    await putProfile(w.store, makeProfile({ id: 'good', ...LAN }))
    await putProfile(w.store, makeProfile({ id: 'off', enabled: false, ...LAN }))
    await putProfile(w.store, makeProfile({ id: 'blank', model: '', ...LAN }))
    await putProfile(w.store, makeProfile({ id: 'orphan', ...LAN }))
    await w.store.providers.delete('prov-orphan')
    await w.defaults.set({ purpose: 'text' }, 'good')
    await w.defaults.set({ purpose: 'vision' }, 'good')
    await w.defaults.set({ consumer: 'a' }, 'gone')
    await w.defaults.set({ consumer: 'b' }, 'off')
    await w.defaults.set({ consumer: 'c' }, 'orphan')
    await w.defaults.set({ consumer: 'd' }, 'blank')

    const answer = await w.parts.provider.getDefaults({})
    const problems = Object.fromEntries(
      answer.map((d) => [
        'consumer' in d.selector ? d.selector.consumer : d.selector.purpose,
        d.problem,
      ]),
    )
    expect(problems).toEqual({
      text: undefined,
      vision: 'no-vision',
      a: 'missing',
      b: 'disabled',
      c: 'not-served',
      d: 'no-model',
    })
  })
})

describe('setDefault refuses a profile that cannot answer', () => {
  it.each([
    ['gone', /does not exist/],
    ['off', /switched off/],
    ['orphan', /provider/],
  ])('%s is refused with the reason and nothing is stored', async (id, reason) => {
    const w = await world()
    await putProfile(w.store, makeProfile({ id: 'off', enabled: false, ...LAN }))
    await putProfile(w.store, makeProfile({ id: 'orphan', ...LAN }))
    await w.store.providers.delete('prov-orphan')
    await expect(
      w.parts.provider.setDefault({ selector: { purpose: 'text' }, profileId: id }),
    ).rejects.toThrow(reason)
    expect(await w.defaults.list()).toEqual([])
  })

  it('a profile without vision is refused for vision and accepted for text; null always clears', async () => {
    const w = await world()
    await putProfile(w.store, makeProfile({ id: 'good', ...LAN }))
    const { setDefault } = w.parts.provider
    await expect(
      setDefault({ selector: { purpose: 'vision' }, profileId: 'good' }),
    ).rejects.toThrow(/images/)
    await setDefault({ selector: { purpose: 'text' }, profileId: 'good' })
    expect(await w.defaults.list()).toHaveLength(1)
    await setDefault({ selector: { purpose: 'text' }, profileId: null })
    expect(await w.defaults.list()).toEqual([])
  })
})

describe('one alert for a broken default', () => {
  async function broken(): Promise<World> {
    const w = await world()
    await putProfile(w.store, makeProfile({ id: 'p', name: 'Desk model', ...LAN }))
    await w.defaults.set({ purpose: 'text' }, 'p')
    recordInstanceSwitch('p', false)
    return w
  }

  it('is raised by the first unanswered call, not by the next ones, even at once', async () => {
    const w = await broken()
    expect(await Promise.all([w.ask(), w.ask('other'), w.ask()])).toEqual([
      'no-profile',
      'no-profile',
      'no-profile',
    ])
    await w.ask()
    expect(w.emitted).toHaveLength(1)
    expect(w.emitted[0]).toMatchObject({ severity: 'warning', status: 'active', read: false })
    expect(w.emitted[0]?.message).toContain('Desk model')
    expect(w.emitted[0]?.message).toContain('switched off')
  })

  it('is not raised again after a restart', async () => {
    const w = await broken()
    await w.ask()
    const again = await world({ records: w.records })
    await again.ask()
    expect(w.emitted).toHaveLength(1)
    expect(again.emitted).toHaveLength(0)
  })

  it('is closed by the repair, and a new break raises one more', async () => {
    const w = await broken()
    await w.ask()
    await w.instances.setInstanceEnabled({ id: 'p', enabled: true })
    await w.watch.settled()
    expect(w.closed).toEqual([w.emitted[0]?.id])
    expect(await w.ask()).toBe('answered')
    await w.instances.setInstanceEnabled({ id: 'p', enabled: false })
    await w.ask()
    await w.ask()
    expect(w.emitted).toHaveLength(2)
  })

  it('is not raised when nothing was ever chosen', async () => {
    const w = await world()
    expect(await w.ask()).toBe('no-profile')
    expect(w.emitted).toEqual([])
  })

  it('is not raised while the switches are not known yet: every profile then reads as off', async () => {
    const w = await world()
    await putProfile(w.store, makeProfile({ id: 'p', ...LAN }))
    await w.defaults.set({ purpose: 'text' }, 'p')
    clearInstanceSwitches()
    beginHydration('ai')
    const late = await world({ records: w.records })
    expect(isHydrationPending('ai')).toBe(true)
    expect(await late.ask()).toBe('no-profile')
    expect(late.emitted).toEqual([])
    expect((await late.parts.provider.getDefaults({}))[0]?.problem).toBeUndefined()
  })

  it('that could not be delivered is tried again by the next call, and never fails the call', async () => {
    const seen: string[] = []
    let down = true
    const w = await world({
      alerts: {
        emit: async (alert) => {
          if (down) throw new Error('alerts are not there yet')
          seen.push(alert.id)
        },
        complete: async () => {},
      },
    })
    await w.defaults.set({ purpose: 'text' }, 'gone')
    expect(await w.ask()).toBe('no-profile')
    down = false
    await w.ask()
    await w.ask()
    expect(seen).toHaveLength(1)
  })
})

describe('deleting or breaking a profile names the defaults that use it', () => {
  it.each(['delete', 'switch off'])('%s', async (how) => {
    const w = await world()
    await putProfile(w.store, makeProfile({ id: 'p', ...LAN }))
    await w.defaults.set({ purpose: 'text' }, 'p')
    await w.defaults.set({ consumer: 'package-confirm' }, 'p')
    if (how === 'delete') await w.instances.deleteInstance({ id: 'p' })
    else await w.instances.setInstanceEnabled({ id: 'p', enabled: false })
    await w.watch.settled()
    const line = w.log.entries.find((e) => e.level === 'warn')
    expect(line?.extras?.meta).toMatchObject({
      profileId: 'p',
      defaults: ['consumer:package-confirm', 'purpose:text'],
    })
  })
})
