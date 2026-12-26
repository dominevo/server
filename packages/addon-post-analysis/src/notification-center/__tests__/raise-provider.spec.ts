/**
 * planning#1504: the `notification-send` provider over a real outbox.
 *
 * Disarm, one per gate:
 *  - read the caller from a field instead of the stamp / drop the stamp check -> "an unstamped
 *    call" and "another addon cannot cancel" fail;
 *  - answer a missing target from a partial catalogue as a refusal -> "a partly read catalogue" fails;
 *  - keep disabled targets of a person -> "a person with one device switched off" fails;
 *  - drop the app-kind check of a person's targets -> "an administrator who owns" and "a person
 *    who owns no phone" fail (planning#1574);
 *  - drop the hold and deadline checks -> "refuses a hold" and "refuses a deadline" fail;
 *  - drop the open check -> "refuses an open target" fails;
 *  - drop the owner / state / read-policy checks -> the three media tests fail;
 *  - count duplicates, or skip the seed -> "raising a key again is free" and "a restart" fail;
 *  - count a held row in the windows, or seed it as one that left at once -> "reminders
 *    scheduled ahead" fails; leave it out of the day -> "still counts in the day" fails;
 *  - count after the store write instead of before -> "two raises at once" fails;
 *  - keep the place of a row that was not stored -> "gives its place back" fails;
 *  - queue the known devices of a person in silence -> "a person some of whose devices" fails;
 *  - report every refusal -> "tells the administrators once per window" fails;
 *  - count a row in the day it was QUEUED in instead of the day it is due in -> "reminders
 *    scheduled for tomorrow" and "no more than a day's worth comes due" fail; seed from the
 *    queue time -> "after a restart" in the latter fails;
 *  - seed once per raise instead of once per addon -> "two first raises at once" fails;
 *  - drop the `finally` that gives a place back -> "a write that throws" fails;
 *  - drop the key lock of `raise` / `cancel` -> "a cancel during a raise to several devices" fails;
 *  - take the key lock after the plan -> "a cancel that arrives while its raise is still
 *    planning" and "a raise that waited behind its key" fail;
 *  - judge the day on rows due AFTER the raise too -> "reminders held for later today" fails;
 *  - keep a failed seed as the shared one -> "a seed that failed" fails.
 */
import type { Alert, ArtifactRow, InMemoryRecords, NotificationRaiseInput } from '@dominevo/types'
import { DOMINEVO_APP_TARGET_KIND, NOTIFIER_GROUP_KIND } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcTargetRef, NcUnreadableHolder } from '../dispatcher.js'
import { NcOutbox } from '../outbox.js'
import { NcRaiseAddonState, type NcAddonRosterEntry } from '../raise/addon-state.js'
import {
  RAISE_ADDON_WINDOW_MAX,
  RAISE_DAY_MS,
  RAISE_TARGET_DAY_MAX,
  RAISE_TARGET_WINDOW_MAX,
  RAISE_WINDOW_MS,
} from '../raise/limits.js'
import { NcRaiseProvider } from '../raise/provider.js'
import { RAISE_DEFAULT_LIFETIME_MS, raiseRuleId } from '../raise/raise-row.js'
import { RAISE_CATALOGUE_PARTIAL } from '../raise/recipients.js'
import { holdWrite } from './support/hold-write.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'

const START = 1_000_000
const clock = { now: START }

function target(id: string, extra: Partial<NcTargetRef> = {}): NcTargetRef {
  return { id, addonId: 'notifier', name: id, kind: 'push', enabled: true, ...extra }
}

/** The Dominevo app on a person's phone or tablet. */
function phone(id: string, ownerUserId: string, extra: Partial<NcTargetRef> = {}): NcTargetRef {
  return target(id, { kind: DOMINEVO_APP_TARGET_KIND, ownerUserId, ...extra })
}

/** Everything an administrator owns beside a phone (planning#1574). */
const ADMIN_OTHER_TARGETS: readonly NcTargetRef[] = [
  target('speaker', { kind: 'speaker', ownerUserId: 'root' }),
  target('chat', { kind: 'chat', ownerUserId: 'root' }),
  target('mail', { kind: 'email', ownerUserId: 'root' }),
  target('family', { kind: NOTIFIER_GROUP_KIND, ownerUserId: 'root', memberIds: ['phone-root'] }),
]

/** The transport's stamp, as it arrives beside the validated input. */
function stamped<T extends object>(input: T, addonId: string): T {
  return Object.assign({}, input, { callerAddonId: addonId })
}

function artifact(overrides: Partial<ArtifactRow> = {}): ArtifactRow {
  return {
    id: 'a'.repeat(32),
    owner: { addonId: 'agenda', kind: 'event', recordId: 'visit-42' },
    mime: 'image/jpeg',
    sizeBytes: 10,
    sha256: 'f'.repeat(64),
    read: { kind: 'signed-in' },
    state: 'committed',
    createdBy: 'system',
    createdAt: START,
    ...overrides,
  }
}

interface World {
  readonly records: InMemoryRecords
  readonly outbox: NcOutbox
  readonly provider: NcRaiseProvider
  readonly alerts: Alert[]
  /** The warnings of the provider, in order. */
  readonly warnings: { readonly message: string; readonly meta: unknown }[]
  targets: readonly NcTargetRef[]
  unreadable: readonly NcUnreadableHolder[]
  catalogueFails: boolean
  /** Held open, the catalogue read answers only once it resolves. */
  catalogueGate: Promise<void> | null
  artifacts: Map<string, ArtifactRow | Error>
  roster: readonly NcAddonRosterEntry[]
  language: string
}

function makeWorld(records: InMemoryRecords = makeNcRecords()): World {
  const outbox = new NcOutbox({
    records: records.records,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: true, delivered: true }),
    now: () => clock.now,
  })
  const alerts: Alert[] = []
  const warnings: World['warnings'] = []
  const world: World = {
    records,
    outbox,
    alerts,
    warnings,
    targets: [
      phone('phone-ann', 'ann'),
      phone('tablet-ann', 'ann'),
      phone('phone-bob', 'bob', { enabled: false }),
      phone('watch-bob', 'bob'),
      phone('phone-dan', 'dan', { enabled: false }),
      target('hall-panel'),
    ],
    unreadable: [],
    catalogueFails: false,
    catalogueGate: null,
    artifacts: new Map(),
    roster: [{ id: 'agenda', name: 'Agenda' }],
    language: 'en',
    provider: new NcRaiseProvider({
      logger: {
        ...makeSilentLogger(),
        warn: (message, extras) => {
          warnings.push({ message, meta: extras?.meta })
        },
      },
      outbox,
      now: () => clock.now,
      catalogue: async () => {
        if (world.catalogueGate !== null) await world.catalogueGate
        if (world.catalogueFails) throw new Error('catalogue down')
        return { targets: world.targets, unreadable: world.unreadable }
      },
      language: () => world.language,
      more: () => 'and {{count}} more',
      closedMore: (left) => `plus ${left}`,
      describeArtifact: async (id) => {
        const row = world.artifacts.get(id) ?? null
        if (row instanceof Error) throw row
        return row
      },
      addonState: new NcRaiseAddonState({
        logger: makeSilentLogger(),
        listAddons: async () => world.roster,
        now: () => clock.now,
      }),
      alert: async (alert) => {
        alerts.push(alert)
      },
    }),
  }
  return world
}

function visit(overrides: Partial<NotificationRaiseInput> = {}): NotificationRaiseInput {
  return {
    occurrenceKey: 'visit:42',
    recipients: [{ kind: 'target', targetId: 'phone-ann' }],
    title: 'Visit at 10',
    body: 'Bring the folder',
    ...overrides,
  }
}

const rows = (world: World) => [...(ncTable(world.records, 'outbox')?.values() ?? [])]
const rowId = (targetId: string, key = 'visit%3A42') =>
  `${raiseRuleId('agenda')}:${key}:${targetId}`

describe('raising through notification-send', () => {
  it('an unstamped call is refused for every recipient and stores nothing', async () => {
    clock.now = START
    const world = makeWorld()
    const answer = await world.provider.raise(
      visit({
        recipients: [
          { kind: 'target', targetId: 'phone-ann' },
          { kind: 'user', userId: 'ann' },
        ],
      }),
    )
    expect(answer.results).toEqual([
      { recipient: 0, status: 'refused', reason: 'caller-required' },
      { recipient: 1, status: 'refused', reason: 'caller-required' },
    ])
    expect(rows(world)).toHaveLength(0)
  })

  it('answers each recipient on its own: a good target is queued, an unknown one refused', async () => {
    clock.now = START
    const world = makeWorld()
    const answer = await world.provider.raise(
      stamped(
        visit({
          recipients: [
            { kind: 'target', targetId: 'phone-ann' },
            { kind: 'target', targetId: 'nowhere' },
            { kind: 'target', targetId: 'phone-bob' },
          ],
        }),
        'agenda',
      ),
    )
    expect(answer.results).toEqual([
      { recipient: 0, targetId: 'phone-ann', status: 'queued', deliveryId: rowId('phone-ann') },
      { recipient: 1, targetId: 'nowhere', status: 'refused', reason: 'unknown-target' },
      { recipient: 2, targetId: 'phone-bob', status: 'refused', reason: 'target-disabled' },
    ])
    expect(rows(world)).toHaveLength(1)
    expect(rows(world)[0]).toMatchObject({ ruleId: 'addon:agenda', targetId: 'phone-ann' })
  })

  it('freezes how long it stays in front, only when the addon asks (planning#1636)', async () => {
    const world = makeWorld()
    await world.provider.raise(stamped(visit({ keepInFront: { minutes: 5 } }), 'agenda'))
    await world.provider.raise(stamped(visit({ occurrenceKey: 'other' }), 'agenda'))
    const [asked, silent] = rows(world)
    expect(asked?.['payload']).toHaveProperty('keepInFront', { minutes: 5 })
    expect(silent?.['payload']).not.toHaveProperty('keepInFront')
  })

  it('a person with several devices gets one row per device', async () => {
    clock.now = START
    const world = makeWorld()
    const answer = await world.provider.raise(
      stamped(visit({ recipients: [{ kind: 'user', userId: 'ann' }] }), 'agenda'),
    )
    expect(answer.results).toEqual([
      { recipient: 0, targetId: 'phone-ann', status: 'queued', deliveryId: rowId('phone-ann') },
      { recipient: 0, targetId: 'tablet-ann', status: 'queued', deliveryId: rowId('tablet-ann') },
    ])
    expect(rows(world).map((row) => row['targetId'])).toEqual(['phone-ann', 'tablet-ann'])
  })

  it('a person with one device switched off is reached on the others only', async () => {
    clock.now = START
    const world = makeWorld()
    const answer = await world.provider.raise(
      stamped(visit({ recipients: [{ kind: 'user', userId: 'bob' }] }), 'agenda'),
    )
    expect(answer.results).toEqual([
      { recipient: 0, targetId: 'watch-bob', status: 'queued', deliveryId: rowId('watch-bob') },
    ])
    expect(rows(world).map((row) => row['targetId'])).toEqual(['watch-bob'])
  })

  it('a person with no device, or only switched-off ones, is refused no-target', async () => {
    clock.now = START
    const world = makeWorld()
    const answer = await world.provider.raise(
      stamped(
        visit({
          recipients: [
            { kind: 'user', userId: 'eve' },
            { kind: 'user', userId: 'dan' },
          ],
        }),
        'agenda',
      ),
    )
    expect(answer.results).toEqual([
      { recipient: 0, status: 'refused', reason: 'no-target' },
      { recipient: 1, status: 'refused', reason: 'no-target' },
    ])
    expect(rows(world)).toHaveLength(0)
  })

  it('an administrator who owns a speaker, a chat, an e-mail and a group is reached on the phone only', async () => {
    clock.now = START
    const world = makeWorld()
    world.targets = [phone('phone-root', 'root'), ...ADMIN_OTHER_TARGETS]
    const answer = await world.provider.raise(
      stamped(visit({ recipients: [{ kind: 'user', userId: 'root' }] }), 'agenda'),
    )
    expect(answer.results).toEqual([
      { recipient: 0, targetId: 'phone-root', status: 'queued', deliveryId: rowId('phone-root') },
    ])
    expect(rows(world).map((row) => row['targetId'])).toEqual(['phone-root'])
  })

  it('a person who owns no phone is refused no-target, whatever else they own, and it is logged', async () => {
    clock.now = START
    const world = makeWorld()
    world.targets = ADMIN_OTHER_TARGETS
    const answer = await world.provider.raise(
      stamped(visit({ recipients: [{ kind: 'user', userId: 'root' }] }), 'agenda'),
    )
    expect(answer.results).toEqual([{ recipient: 0, status: 'refused', reason: 'no-target' }])
    expect(rows(world)).toHaveLength(0)
    expect(world.warnings).toContainEqual({
      message: 'raise not queued for a recipient',
      meta: expect.objectContaining({ recipient: 0, reason: 'no-target' }),
    })
    // A partly read catalogue may be missing the phone: raised again, never refused.
    world.unreadable = [{ addonId: 'other-notifier', error: 'timeout' }]
    const partly = await world.provider.raise(
      stamped(visit({ recipients: [{ kind: 'user', userId: 'root' }] }), 'agenda'),
    )
    expect(partly.results).toEqual([
      { recipient: 0, status: 'failed', error: RAISE_CATALOGUE_PARTIAL },
    ])
  })

  it('a speaker, a chat, an e-mail or a group is reached when it is chosen by id', async () => {
    clock.now = START
    const world = makeWorld()
    world.targets = [phone('phone-root', 'root'), ...ADMIN_OTHER_TARGETS]
    const chosen = ADMIN_OTHER_TARGETS.map(({ id }) => ({ kind: 'target' as const, targetId: id }))
    const answer = await world.provider.raise(stamped(visit({ recipients: chosen }), 'agenda'))
    expect(answer.results.map((result) => result.status)).toEqual(chosen.map(() => 'queued'))
    expect(rows(world).map((row) => row['targetId'])).toEqual(chosen.map((c) => c.targetId))
  })

  it('a partly read catalogue fails the recipient it cannot place, and never refuses it', async () => {
    clock.now = START
    const world = makeWorld()
    world.unreadable = [{ addonId: 'other-notifier', error: 'timeout' }]
    const answer = await world.provider.raise(
      stamped(
        visit({
          recipients: [
            { kind: 'target', targetId: 'nowhere' },
            { kind: 'user', userId: 'eve' },
            { kind: 'user', userId: 'ann' },
          ],
        }),
        'agenda',
      ),
    )
    expect(answer.results.slice(0, 2)).toEqual([
      { recipient: 0, targetId: 'nowhere', status: 'failed', error: RAISE_CATALOGUE_PARTIAL },
      { recipient: 1, status: 'failed', error: RAISE_CATALOGUE_PARTIAL },
    ])
    expect(answer.results.slice(2).map((result) => result.status)).toEqual([
      'queued',
      'queued',
      'failed',
    ])
  })

  it('a person some of whose devices may be missing is reached on the known ones, and told so', async () => {
    clock.now = START
    const world = makeWorld()
    world.unreadable = [{ addonId: 'other-notifier', error: 'timeout' }]
    const answer = await world.provider.raise(
      stamped(visit({ recipients: [{ kind: 'user', userId: 'ann' }] }), 'agenda'),
    )
    expect(answer.results).toEqual([
      { recipient: 0, targetId: 'phone-ann', status: 'queued', deliveryId: rowId('phone-ann') },
      { recipient: 0, targetId: 'tablet-ann', status: 'queued', deliveryId: rowId('tablet-ann') },
      { recipient: 0, status: 'failed', error: RAISE_CATALOGUE_PARTIAL },
    ])
    // Raising again once every holder answers is free for the rows already there.
    world.unreadable = []
    const again = await world.provider.raise(
      stamped(visit({ recipients: [{ kind: 'user', userId: 'ann' }] }), 'agenda'),
    )
    expect(again.results.map((result) => result.status)).toEqual(['duplicate', 'duplicate'])
  })

  it('an unreadable catalogue fails every recipient', async () => {
    clock.now = START
    const world = makeWorld()
    world.catalogueFails = true
    const answer = await world.provider.raise(stamped(visit(), 'agenda'))
    expect(answer.results).toEqual([{ recipient: 0, status: 'failed', error: 'catalogue down' }])
    expect(rows(world)).toHaveLength(0)
  })

  it('freezes the words in the hub language, the source name and the default deadline', async () => {
    clock.now = START
    const world = makeWorld()
    world.language = 'it'
    await world.provider.raise(
      stamped(
        visit({
          translations: { 'it-IT': { title: 'Visita alle 10', body: 'Porta la cartella' } },
          category: 'home',
        }),
        'agenda',
      ),
    )
    expect(rows(world)[0]?.['payload']).toMatchObject({
      ruleName: 'Agenda',
      priority: 3,
      raise: {
        addonId: 'agenda',
        title: 'Visita alle 10',
        body: 'Porta la cartella',
        category: 'home',
        notAfter: START + RAISE_DEFAULT_LIFETIME_MS,
        sourceListed: true,
      },
    })
  })

  it('keeps the addon words when no translation is in the hub language', async () => {
    clock.now = START
    const world = makeWorld()
    await world.provider.raise(
      stamped(visit({ translations: { de: { title: 'Besuch', body: '' } } }), 'agenda'),
    )
    expect(rows(world)[0]?.['payload']).toMatchObject({ raise: { title: 'Visit at 10' } })
  })

  it('holds a row until notBefore, and refuses a hold of more than a day', async () => {
    clock.now = START
    const world = makeWorld()
    const held = await world.provider.raise(
      stamped(visit({ notBefore: START + 600_000 }), 'agenda'),
    )
    expect(held.results[0]?.status).toBe('queued')
    expect(rows(world)[0]).toMatchObject({ nextAttemptAt: START + 600_000 })
    expect(rows(world)[0]?.['payload']).toMatchObject({
      raise: { notAfter: START + 600_000 + RAISE_DEFAULT_LIFETIME_MS },
    })
    const early = await world.provider.raise(
      stamped(visit({ occurrenceKey: 'far', notBefore: START + 25 * 3_600_000 }), 'agenda'),
    )
    expect(early.results).toEqual([{ recipient: 0, status: 'refused', reason: 'too-early' }])
    expect(rows(world)).toHaveLength(1)
  })

  it('refuses a deadline that already passed, or that comes before the hold ends', async () => {
    clock.now = START
    const world = makeWorld()
    const past = await world.provider.raise(stamped(visit({ notAfter: START - 1 }), 'agenda'))
    const inverted = await world.provider.raise(
      stamped(visit({ notBefore: START + 600_000, notAfter: START + 300_000 }), 'agenda'),
    )
    expect(past.results).toEqual([{ recipient: 0, status: 'refused', reason: 'too-late' }])
    expect(inverted.results).toEqual([{ recipient: 0, status: 'refused', reason: 'too-late' }])
    expect(rows(world)).toHaveLength(0)
  })

  it('refuses an open target that is not a web address or a kind:value screen', async () => {
    clock.now = START
    const world = makeWorld()
    const script = await world.provider.raise(
      stamped(visit({ open: { url: 'javascript:alert(1)' } }), 'agenda'),
    )
    const shapeless = await world.provider.raise(
      stamped(visit({ open: { app: 'calendar', target: 'no-kind' } }), 'agenda'),
    )
    expect(script.results).toEqual([{ recipient: 0, status: 'refused', reason: 'bad-open' }])
    expect(shapeless.results).toEqual([{ recipient: 0, status: 'refused', reason: 'bad-open' }])
    const good = await world.provider.raise(
      stamped(visit({ open: { app: 'calendar', target: 'event:42' } }), 'agenda'),
    )
    expect(good.results[0]?.status).toBe('queued')
  })
})

describe('the media of a raise', () => {
  const ID = 'a'.repeat(32)
  const media = [{ artifactId: ID, mediaType: 'image' as const }]

  it('must be stored and committed: an unknown or staged file is unavailable', async () => {
    clock.now = START
    const world = makeWorld()
    const unknown = await world.provider.raise(stamped(visit({ media }), 'agenda'))
    world.artifacts.set(ID, artifact({ state: 'staged' }))
    const staged = await world.provider.raise(stamped(visit({ media }), 'agenda'))
    for (const answer of [unknown, staged]) {
      expect(answer.results).toEqual([
        { recipient: 0, status: 'refused', reason: 'media-unavailable' },
      ])
    }
    world.artifacts.set(ID, new Error('store down'))
    const unreadable = await world.provider.raise(stamped(visit({ media }), 'agenda'))
    expect(unreadable.results[0]).toMatchObject({ status: 'failed' })
    expect(rows(world)).toHaveLength(0)
  })

  it('must be the caller’s own file', async () => {
    clock.now = START
    const world = makeWorld()
    world.artifacts.set(ID, artifact({ owner: { addonId: 'other', kind: 'event', recordId: 'x' } }))
    const answer = await world.provider.raise(stamped(visit({ media }), 'agenda'))
    expect(answer.results).toEqual([{ recipient: 0, status: 'refused', reason: 'media-not-yours' }])
  })

  it('must be readable by each recipient: only the one that may read it is queued', async () => {
    clock.now = START
    const world = makeWorld()
    world.artifacts.set(ID, artifact({ read: { kind: 'users', userIds: ['ann'] } }))
    const answer = await world.provider.raise(
      stamped(
        visit({
          media,
          recipients: [
            { kind: 'target', targetId: 'phone-ann' },
            { kind: 'target', targetId: 'watch-bob' },
            { kind: 'target', targetId: 'hall-panel' },
          ],
        }),
        'agenda',
      ),
    )
    expect(answer.results.map((result) => result.status)).toEqual(['queued', 'refused', 'refused'])
    expect(answer.results[1]).toMatchObject({ reason: 'media-not-readable' })
    expect(rows(world)[0]?.['payload']).toMatchObject({
      artifacts: [{ artifactId: ID, mediaType: 'image', mime: 'image/jpeg', name: 'image-1.jpeg' }],
    })
  })
})

describe('the key of a raise in the logs', () => {
  const TITLED = 'ready:A Secret Title'
  const about = (overrides: Partial<NotificationRaiseInput> = {}) =>
    visit({ occurrenceKey: TITLED, subject: { ids: ['title-1'] }, ...overrides })

  /** One world per refusal that writes the key of the raise. */
  async function warningsOfEveryRefusal(input: NotificationRaiseInput): Promise<string[]> {
    clock.now = START
    const unstamped = makeWorld()
    await unstamped.provider.raise(input)
    const catalogueDown = makeWorld()
    catalogueDown.catalogueFails = true
    await catalogueDown.provider.raise(stamped(input, 'agenda'))
    const noPhone = makeWorld()
    noPhone.targets = ADMIN_OTHER_TARGETS
    await noPhone.provider.raise(
      stamped({ ...input, recipients: [{ kind: 'user', userId: 'root' }] }, 'agenda'),
    )
    const partly = makeWorld()
    partly.unreadable = [{ addonId: 'other-notifier', error: 'timeout' }]
    await partly.provider.raise(
      stamped({ ...input, recipients: [{ kind: 'user', userId: 'ann' }] }, 'agenda'),
    )
    const worlds = [unstamped, catalogueDown, noPhone, partly]
    for (const world of worlds) expect(world.warnings).toHaveLength(1)
    return worlds.map((world) => JSON.stringify(world.warnings))
  }

  it('is a digest when the raise names a subject, the same in every line', async () => {
    const lines = await warningsOfEveryRefusal(about())
    const digests = lines.map((line) => /sha256:[0-9a-f]{12}/.exec(line)?.[0])
    for (const line of lines) expect(line).not.toContain('Secret')
    expect(digests[0]).toBeDefined()
    expect(new Set(digests).size).toBe(1)
  })

  it('is written as it is when the raise is about nothing hidden', async () => {
    const lines = await warningsOfEveryRefusal(visit())
    for (const line of lines) expect(line).toContain('visit:42')
  })
})

describe('the allowance of an addon', () => {
  async function fill(world: World, count: number, from = 0): Promise<void> {
    for (let index = from; index < from + count; index += 1) {
      const answer = await world.provider.raise(
        stamped(visit({ occurrenceKey: `k${index}` }), 'agenda'),
      )
      expect(answer.results[0]?.status).toBe('queued')
    }
  }

  it('refuses the row past the window with when to try again, and tells the administrators once per window', async () => {
    clock.now = START
    const world = makeWorld()
    await fill(world, RAISE_TARGET_WINDOW_MAX)
    clock.now = START + 1_000
    const over = await world.provider.raise(stamped(visit({ occurrenceKey: 'over' }), 'agenda'))
    const again = await world.provider.raise(stamped(visit({ occurrenceKey: 'again' }), 'agenda'))
    expect(over.results).toEqual([
      {
        recipient: 0,
        targetId: 'phone-ann',
        status: 'refused',
        reason: 'rate-limited',
        retryAfterMs: RAISE_WINDOW_MS - 1_000,
      },
    ])
    expect(again.results[0]).toMatchObject({ reason: 'rate-limited' })
    expect(rows(world)).toHaveLength(RAISE_TARGET_WINDOW_MAX)
    expect(world.alerts).toHaveLength(1)
    expect(world.alerts[0]).toMatchObject({ source: { type: 'addon', id: 'agenda' } })
    // Another target of the same addon is still open, and so is the window once it frees.
    const other = await world.provider.raise(
      stamped(
        visit({ occurrenceKey: 'other', recipients: [{ kind: 'target', targetId: 'tablet-ann' }] }),
        'agenda',
      ),
    )
    expect(other.results[0]?.status).toBe('queued')
    clock.now = START + RAISE_WINDOW_MS + 1
    await fill(world, 1, 100)
  })

  it('raising a key again is free: a duplicate does not count', async () => {
    clock.now = START
    const world = makeWorld()
    await fill(world, RAISE_TARGET_WINDOW_MAX - 1)
    for (let round = 0; round < 3; round += 1) {
      const dup = await world.provider.raise(stamped(visit({ occurrenceKey: 'k0' }), 'agenda'))
      expect(dup.results).toEqual([
        {
          recipient: 0,
          targetId: 'phone-ann',
          status: 'duplicate',
          deliveryId: rowId('phone-ann', 'k0'),
        },
      ])
    }
    await fill(world, 1, 50)
  })

  it('a restart does not hand out a new allowance: the counters come back from the stored rows', async () => {
    clock.now = START
    const world = makeWorld()
    await fill(world, RAISE_TARGET_WINDOW_MAX)
    const restarted = makeWorld(world.records)
    const over = await restarted.provider.raise(stamped(visit({ occurrenceKey: 'over' }), 'agenda'))
    expect(over.results[0]).toMatchObject({ status: 'refused', reason: 'rate-limited' })
  })

  it('reminders scheduled ahead are outside the ten-minute windows, at raise time and after a restart', async () => {
    clock.now = START
    const world = makeWorld()
    const later = START + 12 * 3_600_000
    for (let index = 0; index < RAISE_ADDON_WINDOW_MAX + 1; index += 1) {
      const answer = await world.provider.raise(
        stamped(visit({ occurrenceKey: `later${index}`, notBefore: later + index }), 'agenda'),
      )
      expect(answer.results[0]?.status).toBe('queued')
    }
    // The windows are untouched: what leaves now still has its whole allowance.
    await fill(world, RAISE_TARGET_WINDOW_MAX)
    const restarted = makeWorld(world.records)
    const over = await restarted.provider.raise(stamped(visit({ occurrenceKey: 'over' }), 'agenda'))
    expect(over.results[0]).toMatchObject({
      status: 'refused',
      reason: 'rate-limited',
      retryAfterMs: RAISE_WINDOW_MS,
    })
    const tablet = await restarted.provider.raise(
      stamped(
        visit({ occurrenceKey: 'tab', recipients: [{ kind: 'target', targetId: 'tablet-ann' }] }),
        'agenda',
      ),
    )
    expect(tablet.results[0]?.status).toBe('queued')
  })

  it('a reminder scheduled ahead still counts in the day of its target', async () => {
    clock.now = START
    const world = makeWorld()
    const later = START + 12 * 3_600_000
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      const answer = await world.provider.raise(
        stamped(visit({ occurrenceKey: `later${index}`, notBefore: later }), 'agenda'),
      )
      expect(answer.results[0]?.status).toBe('queued')
    }
    const over = await world.provider.raise(
      stamped(visit({ occurrenceKey: 'over', notBefore: later }), 'agenda'),
    )
    expect(over.results[0]).toMatchObject({ status: 'refused', reason: 'rate-limited' })
    expect(rows(world)).toHaveLength(RAISE_TARGET_DAY_MAX)
  })

  it('two raises at once cannot both take the last place of a window', async () => {
    clock.now = START
    const world = makeWorld()
    await fill(world, RAISE_TARGET_WINDOW_MAX - 1)
    const both = await Promise.all([
      world.provider.raise(stamped(visit({ occurrenceKey: 'left' }), 'agenda')),
      world.provider.raise(stamped(visit({ occurrenceKey: 'right' }), 'agenda')),
    ])
    expect(both.map((answer) => answer.results[0]?.status).sort()).toEqual(['queued', 'refused'])
    expect(rows(world)).toHaveLength(RAISE_TARGET_WINDOW_MAX)
  })

  it('a row that could not be stored gives its place back', async () => {
    clock.now = START
    const world = makeWorld()
    await fill(world, RAISE_TARGET_WINDOW_MAX - 1)
    world.records.failWrites(true)
    const refused = await world.provider.raise(stamped(visit({ occurrenceKey: 'lost' }), 'agenda'))
    world.records.failWrites(false)
    expect(refused.results[0]?.status).toBe('failed')
    await fill(world, 1, 70)
  })

  it('reminders scheduled for tomorrow do not block what leaves today', async () => {
    clock.now = START
    const world = makeWorld()
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      const answer = await world.provider.raise(
        stamped(
          visit({ occurrenceKey: `later${index}`, notBefore: START + RAISE_DAY_MS }),
          'agenda',
        ),
      )
      expect(answer.results[0]?.status).toBe('queued')
    }
    await fill(world, 1)
  })

  it('reminders held for later today do not block what leaves now', async () => {
    clock.now = START
    const world = makeWorld()
    const later = START + 23 * 3_600_000
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      const answer = await world.provider.raise(
        stamped(visit({ occurrenceKey: `later${index}`, notBefore: later }), 'agenda'),
      )
      expect(answer.results[0]?.status).toBe('queued')
    }
    await fill(world, 1)
    // One more due in the day that ends after them is one too many.
    const over = await world.provider.raise(
      stamped(visit({ occurrenceKey: 'over', notBefore: later + 1 }), 'agenda'),
    )
    expect(over.results[0]).toMatchObject({
      status: 'refused',
      reason: 'rate-limited',
      retryAfterMs: later + RAISE_DAY_MS - START,
    })
  })

  it('a seed that failed is not kept: the next raise reads the stored rows again', async () => {
    clock.now = START
    const world = makeWorld()
    world.records.failReads(true)
    const both = await Promise.all([
      world.provider.raise(stamped(visit({ occurrenceKey: 'a' }), 'agenda')),
      world.provider.raise(stamped(visit({ occurrenceKey: 'b' }), 'agenda')),
    ])
    world.records.failReads(false)
    expect(both.map((answer) => answer.results[0]?.status)).toEqual(['failed', 'failed'])
    await fill(world, 1)
  })

  it('a raise that waited behind its key is judged as it is when its turn comes', async () => {
    clock.now = START
    const world = makeWorld()
    await fill(world, RAISE_TARGET_WINDOW_MAX)
    await world.provider.raise(stamped(visit({ notBefore: START + 3_600_000 }), 'agenda'))
    const release = holdWrite(world.outbox, (written) => written.includes('cancelled'), false)
    const cancel = world.provider.cancel(stamped({ occurrenceKeys: ['visit:42'] }, 'agenda'))
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    // Held for one second when it is asked for; its turn comes two seconds later.
    const again = world.provider.raise(stamped(visit({ notBefore: START + 1_000 }), 'agenda'))
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    clock.now = START + 2_000
    release()
    expect((await cancel).results[0]?.status).toBe('cancelled')
    // It leaves at once now, so the ten-minute window of its target judges it.
    expect((await again).results[0]).toMatchObject({ status: 'refused', reason: 'rate-limited' })
  })

  it('no more than a day’s worth comes due within one day at one target, also after a restart', async () => {
    clock.now = START
    const world = makeWorld()
    const due = START + RAISE_DAY_MS
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      const answer = await world.provider.raise(
        stamped(visit({ occurrenceKey: `later${index}`, notBefore: due }), 'agenda'),
      )
      expect(answer.results[0]?.status).toBe('queued')
    }
    // A day later the rows were queued more than a day ago, and they are due now.
    clock.now = due - 1_000
    const refused = {
      status: 'refused',
      reason: 'rate-limited',
      // Truthful: the day of the rows already due then ends a day after they are due.
      retryAfterMs: RAISE_DAY_MS + 1_000,
    }
    const more = visit({ occurrenceKey: 'more', notBefore: due + 60_000 })
    expect((await world.provider.raise(stamped(more, 'agenda'))).results[0]).toMatchObject(refused)
    // An hour after they were due the hub restarts: the rows were queued more than a day ago,
    // and they still count in the day of what is due now.
    clock.now = due + 3_600_000
    const restarted = makeWorld(world.records)
    const late = visit({ occurrenceKey: 'late', notBefore: clock.now + 60_000 })
    expect((await restarted.provider.raise(stamped(late, 'agenda'))).results[0]).toMatchObject({
      ...refused,
      retryAfterMs: RAISE_DAY_MS - 3_600_000,
    })
    expect(rows(world)).toHaveLength(RAISE_TARGET_DAY_MAX)
    clock.now = due + RAISE_DAY_MS
    await fill(restarted, 1)
  })

  it('two first raises at once after a restart count from one seed', async () => {
    clock.now = START
    const world = makeWorld()
    await fill(world, RAISE_TARGET_WINDOW_MAX - 1)
    const restarted = makeWorld(world.records)
    // A second read of the stored rows, were there one, answers late with what it saw early.
    const raisedSince: unknown = Reflect.get(restarted.outbox, 'raisedSince')
    if (typeof raisedSince !== 'function') throw new Error('the outbox has no raisedSince')
    let reads = 0
    Reflect.set(restarted.outbox, 'raisedSince', async (...args: unknown[]): Promise<unknown> => {
      reads += 1
      const late = reads > 1
      const out: unknown = await Reflect.apply(raisedSince, restarted.outbox, args)
      if (late) await new Promise<void>((resolve) => setTimeout(resolve, 5))
      return out
    })
    const both = await Promise.all([
      restarted.provider.raise(stamped(visit({ occurrenceKey: 'left' }), 'agenda')),
      restarted.provider.raise(stamped(visit({ occurrenceKey: 'right' }), 'agenda')),
    ])
    expect(both.map((answer) => answer.results[0]?.status).sort()).toEqual(['queued', 'refused'])
    expect(rows(world)).toHaveLength(RAISE_TARGET_WINDOW_MAX)
    expect(reads).toBe(1)
  })

  it('a write that throws gives its place back, and does not hold the key', async () => {
    clock.now = START
    const world = makeWorld()
    await fill(world, RAISE_TARGET_WINDOW_MAX - 1)
    const raiseRow: unknown = Reflect.get(world.outbox, 'raiseRow')
    Reflect.set(world.outbox, 'raiseRow', async () => {
      throw new Error('row could not be built')
    })
    await expect(
      world.provider.raise(stamped(visit({ occurrenceKey: 'lost' }), 'agenda')),
    ).rejects.toThrow('row could not be built')
    Reflect.set(world.outbox, 'raiseRow', raiseRow)
    const cancelled = await world.provider.cancel(stamped({ occurrenceKeys: ['lost'] }, 'agenda'))
    expect(cancelled.results).toEqual([{ occurrenceKey: 'lost', status: 'not-found', rows: 0 }])
    await fill(world, 1, 70)
  })

  it('stores nothing while the rows it counts from cannot be read', async () => {
    clock.now = START
    const world = makeWorld()
    world.records.failReads(true)
    const answer = await world.provider.raise(stamped(visit(), 'agenda'))
    world.records.failReads(false)
    expect(answer.results[0]).toMatchObject({ recipient: 0, status: 'failed' })
    expect(rows(world)).toHaveLength(0)
  })
})

describe('cancelling through notification-send', () => {
  it('another addon cannot cancel a key that is not its own', async () => {
    clock.now = START
    const world = makeWorld()
    await world.provider.raise(stamped(visit({ notBefore: START + 600_000 }), 'agenda'))
    const foreign = await world.provider.cancel(
      stamped({ occurrenceKeys: ['visit:42'] }, 'weather'),
    )
    const unstamped = await world.provider.cancel({ occurrenceKeys: ['visit:42'] })
    expect(foreign.results).toEqual([{ occurrenceKey: 'visit:42', status: 'not-found', rows: 0 }])
    expect(unstamped.results).toEqual([{ occurrenceKey: 'visit:42', status: 'not-found', rows: 0 }])
    expect(rows(world)[0]).toMatchObject({ status: 'pending' })
    const own = await world.provider.cancel(stamped({ occurrenceKeys: ['visit:42'] }, 'agenda'))
    expect(own.results).toEqual([{ occurrenceKey: 'visit:42', status: 'cancelled', rows: 1 }])
    expect(rows(world)[0]).toMatchObject({ status: 'dead' })
  })

  it('a cancel during a raise to several devices covers them all: none is sent afterwards', async () => {
    clock.now = START
    const world = makeWorld()
    await world.outbox.load()
    // The first row is stored, and the outbox has not heard of it yet.
    const stillPending = (targetId: string) => (written: string) =>
      written.includes(targetId) && written.includes('"pending"')
    const release = holdWrite(world.outbox, stillPending('phone-ann'), true)
    const releaseSecond = holdWrite(world.outbox, stillPending('tablet-ann'), true)
    const raise = world.provider.raise(
      stamped(visit({ recipients: [{ kind: 'user', userId: 'ann' }] }), 'agenda'),
    )
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    const cancel = world.provider.cancel(stamped({ occurrenceKeys: ['visit:42'] }, 'agenda'))
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    release()
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    releaseSecond()
    expect((await raise).results.map((result) => result.status)).toEqual(['queued', 'queued'])
    expect((await cancel).results).toEqual([
      { occurrenceKey: 'visit:42', status: 'cancelled', rows: 2 },
    ])
    await world.outbox.drainOnce()
    await world.outbox.idle()
    expect(rows(world).map((row) => row['status'])).toEqual(['dead', 'dead'])
  })

  it('a cancel that arrives while its raise is still planning waits for it: nothing is sent', async () => {
    clock.now = START
    const world = makeWorld()
    await world.outbox.load()
    let open: () => void = () => undefined
    world.catalogueGate = new Promise<void>((resolve) => {
      open = resolve
    })
    const raise = world.provider.raise(stamped(visit(), 'agenda'))
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    const cancel = world.provider.cancel(stamped({ occurrenceKeys: ['visit:42'] }, 'agenda'))
    await new Promise<void>((resolve) => setTimeout(resolve, 5))
    open()
    expect((await raise).results[0]?.status).toBe('queued')
    expect((await cancel).results).toEqual([
      { occurrenceKey: 'visit:42', status: 'cancelled', rows: 1 },
    ])
    await world.outbox.drainOnce()
    await world.outbox.idle()
    expect(rows(world).map((row) => row['status'])).toEqual(['dead'])
  })
})
