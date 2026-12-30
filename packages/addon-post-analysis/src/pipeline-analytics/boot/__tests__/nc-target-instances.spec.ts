/**
 * The dispatcher's targets are the instances of `notification-output`. A Telegram target with a token
 * that is SWITCHED OFF still resolves by the id a rule names (the dispatcher decides what to do with a
 * disabled target), carries its kind's budgets, and a provider that cannot be read is named, never an
 * empty list (D315, D49): the readable targets are still delivered, and a target of the unreadable
 * holder is retried as transient.
 */
import {
  buildNotificationTargetInstances,
  type InstanceApi,
  instanceSourceOverApi,
  makeInMemoryRecords,
  NotificationTargetStore,
  notificationTargetKinds,
  NOTIFIER_GROUP_KIND,
  type TargetKind,
  type TargetOwnership,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NcDispatcher, type NcTargetRef } from '../../../notification-center/dispatcher.js'
import type { NcOutboxEntry } from '../../../notification-center/outbox.js'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import { readNcTargets } from '../nc-target-instances.js'

const TELEGRAM: TargetKind = {
  kind: 'telegram',
  label: 'Telegram',
  icon: 'send',
  addonId: 'notifiers',
  supportsDiscovery: false,
  configSchema: {
    sections: [
      {
        id: 'tg',
        title: 'Telegram',
        fields: [
          { type: 'password', key: 'botToken', label: 'Token' },
          { type: 'text', key: 'chatId', label: 'Chat' },
        ],
      },
    ],
  },
  caps: {
    attachments: { mediaTypes: [], mode: 'url', max: 0 },
    actions: 3,
    actionIcons: false,
    levels: [],
    format: ['text'],
    clickUrl: false,
    sound: false,
    ttl: false,
    bodyMaxLen: 4096,
  },
}

/** The cluster as the hub answers: `notifiers` serves a Telegram target; `import-alexa` can be down. */
async function api(alexaDown = false, extraConfig: Record<string, unknown> = {}) {
  const memory = makeInMemoryRecords('notifiers')
  const kinds = notificationTargetKinds([TELEGRAM])
  await memory.records.declare(kinds)
  const store = NotificationTargetStore.of(memory.records, 'notifiers', kinds, [TELEGRAM])
  await store.upsert({
    id: 'tg-1',
    name: 'Phone',
    kind: 'telegram',
    addonId: 'notifiers',
    enabled: false,
    config: { botToken: 'tok', chatId: '42', ownerUserId: 'u-7', ...extraConfig },
  })
  const provider = buildNotificationTargetInstances(
    memory.records,
    {
      descriptors: [TELEGRAM],
      kinds,
      mintId: () => 'minted',
      canProbe: () => false,
    },
    NO_ADMIN,
  )
  const holders = alexaDown ? ['notifiers', 'import-alexa'] : ['notifiers']
  const fake: InstanceApi = {
    capabilities: {
      getCapability: {
        query: async ({ name }) => ({
          providers:
            name === 'integration-instances' || name === 'notification-output' ? holders : [],
        }),
      },
    },
    integrationInstances: {
      describe: {
        query: async ({ addonId }) =>
          addonId === 'import-alexa'
            ? Promise.reject(new Error('holder down'))
            : provider.describe(),
      },
      listInstances: { query: async () => provider.listInstances() },
    },
  }
  return fake
}

/** The same cluster, its one instance answering these values, as another holder would serve it. */
async function served(
  formValues: Record<string, unknown>,
  kind: string = TELEGRAM.kind,
): Promise<InstanceApi> {
  const base = await api()
  return {
    ...base,
    integrationInstances: {
      describe: {
        query: async (input) => {
          const described = await base.integrationInstances.describe.query(input)
          return { ...described, kinds: described.kinds.map((k) => ({ ...k, id: kind })) }
        },
      },
      listInstances: {
        query: async (input) =>
          (await base.integrationInstances.listInstances.query(input)).map((i) => ({
            ...i,
            kind,
            formValues: { ...i.formValues, ...formValues },
          })),
      },
    },
  }
}

function entry(targetId: string): NcOutboxEntry {
  return {
    id: `rule-1:trk-1:${targetId}`,
    ruleId: 'rule-1',
    targetId,
    deviceId: 102,
    recordKind: 'object-event',
    recordId: 'ev-1',
    trackId: 'trk-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 100,
    updatedAt: 100,
    payload: {
      ruleName: 'Parking',
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: 102,
        trackId: 'trk-1',
        eventId: 'ev-1',
        className: 'vehicle',
        zones: [],
        timestamp: 1_753_000_000_000,
      },
    },
  }
}

const NO_ADMIN: TargetOwnership = { logger: makeSilentLogger(), breakGlassAdmin: async () => null }

describe('readNcTargets', () => {
  it('resolves a switched-off Telegram target by its id, with the budgets and fields of its kind and its owner', async () => {
    const read = await readNcTargets(instanceSourceOverApi(await api()), [TELEGRAM])
    expect(read.unreadable).toEqual([])
    expect(read.targets).toEqual([
      {
        id: 'tg-1',
        addonId: 'notifiers',
        name: 'Phone',
        kind: 'telegram',
        enabled: false,
        ownerUserId: 'u-7',
        bodyMaxLen: 4096,
        maxActions: 3,
        // What the kind delivers (D1030), read from its caps.
        fields: ['title', 'body', 'actions'],
        discardsUnlock: true,
      },
    ])
  })

  it('says a target discards the unlock only when its kind answered and does not declare it', async () => {
    const discards = async (kinds: readonly TargetKind[]): Promise<boolean | undefined> =>
      (await readNcTargets(instanceSourceOverApi(await api()), kinds)).targets[0]?.discardsUnlock
    const honours: TargetKind = { ...TELEGRAM, caps: { ...TELEGRAM.caps, actionUnlock: true } }
    expect(await discards([TELEGRAM])).toBe(true)
    expect(await discards([honours])).toBeUndefined()
    expect(await discards([])).toBeUndefined()
  })

  it('carries how much one notification to a kind that takes images holds, and nothing when unknown', async () => {
    const withImages = (mediaTypes: ('image' | 'video')[], max: number): TargetKind => ({
      ...TELEGRAM,
      caps: { ...TELEGRAM.caps, attachments: { mediaTypes, mode: 'url', max } },
    })
    const room = async (kinds: readonly TargetKind[]): Promise<NcTargetRef['attachmentRoom']> =>
      (await readNcTargets(instanceSourceOverApi(await api()), kinds)).targets[0]?.attachmentRoom
    expect(await room([withImages(['image'], 3)])).toEqual({ max: 3, mediaTypes: ['image'] })
    expect(await room([withImages(['image'], 1)])).toEqual({ max: 1, mediaTypes: ['image'] })
    expect(await room([withImages(['video'], 5)])).toBeUndefined()
    expect(await room([])).toBeUndefined()
  })

  it('carries what a phone does with footage still being made, and nothing for a word it does not know', async () => {
    const lateMedia = async (said: unknown): Promise<NcTargetRef['lateMedia']> =>
      (await readNcTargets(instanceSourceOverApi(await served({ lateMedia: said })), [TELEGRAM]))
        .targets[0]?.lateMedia
    expect(await lateMedia('left-out')).toBe('left-out')
    expect(await lateMedia('pending')).toBe('pending')
    expect(await lateMedia('later')).toBeUndefined()
    expect(await lateMedia(undefined)).toBeUndefined()
  })

  it('says a group holds a member that is sent to only when others were not reached', async () => {
    const group: TargetKind = { ...TELEGRAM, kind: NOTIFIER_GROUP_KIND }
    const read = async (second: Record<string, unknown>): Promise<NcTargetRef | undefined> =>
      (
        await readNcTargets(
          instanceSourceOverApi(
            await served({ members: [{ targetId: 'a' }, second] }, NOTIFIER_GROUP_KIND),
          ),
          [group],
        )
      ).targets[0]
    const plain = await read({ targetId: 'b' })
    expect(plain?.memberIds).toEqual(['a', 'b'])
    expect(plain?.hasFallbackMembers).toBeUndefined()
    const fallback = await read({ targetId: 'b', onlyIfUndelivered: ['a'] })
    expect(fallback?.memberIds).toEqual(['a', 'b'])
    expect(fallback?.hasFallbackMembers).toBe(true)
  })

  it('names the holder that cannot be read and still returns the readable targets', async () => {
    const read = await readNcTargets(instanceSourceOverApi(await api(true)), [TELEGRAM])
    expect(read.targets.map((t) => t.id)).toEqual(['tg-1'])
    expect(read.unreadable).toEqual([{ addonId: 'import-alexa', error: 'holder down' }])
  })

  it('reports a notification provider that serves no integration-instances as unreadable, never drops it', async () => {
    const fake = await api()
    const older: InstanceApi = {
      ...fake,
      capabilities: {
        getCapability: {
          query: async ({ name }) => ({
            providers:
              name === 'notification-output'
                ? ['notifiers', 'import-alexa']
                : name === 'integration-instances'
                  ? ['notifiers']
                  : [],
          }),
        },
      },
      integrationInstances: {
        describe: {
          query: (input) =>
            input.addonId === 'import-alexa'
              ? Promise.reject(new Error('no integration-instances provider'))
              : fake.integrationInstances.describe.query(input),
        },
        listInstances: fake.integrationInstances.listInstances,
      },
    }
    const read = await readNcTargets(instanceSourceOverApi(older), [TELEGRAM])
    expect(read.targets.map((t) => t.id)).toEqual(['tg-1'])
    expect(read.unreadable).toEqual([
      { addonId: 'import-alexa', error: 'no integration-instances provider' },
    ])
  })

  it('throws only when NOTHING was readable', async () => {
    const api = {
      capabilities: {
        getCapability: {
          query: async () => ({ providers: ['import-alexa'] }),
        },
      },
      integrationInstances: {
        describe: { query: () => Promise.reject(new Error('holder down')) },
        listInstances: { query: async () => [] },
      },
    } satisfies InstanceApi
    await expect(readNcTargets(instanceSourceOverApi(api), [TELEGRAM])).rejects.toThrow(
      /import-alexa \(holder down\)/,
    )
  })

  it('omits the budgets when the kind catalog did not answer', async () => {
    const read = await readNcTargets(instanceSourceOverApi(await api()), [])
    expect(read.targets[0]).not.toHaveProperty('bodyMaxLen')
    expect(read.targets[0]).toMatchObject({ id: 'tg-1', enabled: false })
  })
})

describe('the dispatcher over a catalog with one unreadable holder', () => {
  async function dispatcherOver(alexaDown: boolean) {
    const fake = await api(alexaDown)
    let unreadable: readonly { addonId: string; error: string }[] = []
    const sends: string[] = []
    const dispatcher = new NcDispatcher({
      logger: makeSilentLogger(),
      listTargets: async () => {
        const read = await readNcTargets(instanceSourceOverApi(fake), [TELEGRAM])
        unreadable = read.unreadable
        return read.targets.map((t) => ({ ...t, enabled: true }))
      },
      unreadableTargetHolders: () => unreadable,
      send: async (input) => {
        sends.push(input.targetId)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Parking',
      now: () => 1_753_000_001_000,
      sleep: async () => undefined,
    })
    return { dispatcher, sends }
  }

  it('delivers to the healthy target while the alexa target is retried as transient', async () => {
    const h = await dispatcherOver(true)
    const delivered = await h.dispatcher.deliver(entry('tg-1'))
    expect(delivered.ok).toBe(true)
    expect(h.sends).toEqual(['tg-1'])
    await expect(h.dispatcher.deliver(entry('alexa-echo-1'))).rejects.toThrow(/transient/)
    expect(h.sends).toEqual(['tg-1'])
  })

  it('a target absent from a WHOLE catalog is still a permanent failure', async () => {
    const h = await dispatcherOver(false)
    const result = await h.dispatcher.deliver(entry('alexa-echo-1'))
    expect(result.ok).toBe(false)
  })
})

describe('the per-target concurrency limit reaches the dispatcher (planning#986)', () => {
  async function limited() {
    const fake = await api(false, { maxConcurrent: 3 })
    let now = 1_753_000_001_000
    const dispatcher = new NcDispatcher({
      logger: makeSilentLogger(),
      listTargets: async () =>
        (await readNcTargets(instanceSourceOverApi(fake), [TELEGRAM])).targets,
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Parking',
      now: () => now,
      sleep: async () => undefined,
    })
    return { dispatcher, advance: (ms: number) => void (now += ms) }
  }

  it('a maxConcurrent set on the target instance is the limit the outbox reads', async () => {
    const h = await limited()
    expect(h.dispatcher.deliveryConcurrencyLimit('tg-1')).toBeNull()
    await h.dispatcher.deliver({ ...entry('tg-1') })
    expect(h.dispatcher.deliveryConcurrencyLimit('tg-1')).toBe(3)
  })

  it('the last known limit stands after the target cache expires', async () => {
    const h = await limited()
    await h.dispatcher.deliver({ ...entry('tg-1') })
    h.advance(24 * 60 * 60_000)
    expect(h.dispatcher.deliveryConcurrencyLimit('tg-1')).toBe(3)
  })

  it('a target with no maxConcurrent has no limit', async () => {
    const fake = await api()
    const read = await readNcTargets(instanceSourceOverApi(fake), [TELEGRAM])
    expect(read.targets[0]?.maxConcurrent).toBeUndefined()
  })
})
