/**
 * planning#1504: the notification centre serves the `notification-send` door and asks the
 * roster about a raised row before it sends it.
 *
 * Disarm:
 *  - drop `raiseSourceGone` from the outbox the centre builds -> "a row whose addon was
 *    removed" fails (the held row is sent too);
 *  - drop the roster watch from the drain tick -> "a row due an hour after its addon was
 *    removed" fails (its first attempt is the first sighting, so it is sent);
 *  - watch with no raised row waiting -> "nothing raised, nothing read" fails.
 */
import type { InMemoryRecords } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import {
  RAISE_ROSTER_FRESH_MS,
  RAISE_ROSTER_WATCH_MS,
  RAISE_SOURCE_GONE_CONFIRM_MS,
  type NcAddonRosterEntry,
} from '../raise/addon-state.js'
import { RAISE_SOURCE_UNAVAILABLE } from '../raise/raise-row.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const centers: NotificationCenter[] = []

afterEach(async () => {
  await Promise.all(centers.map((c) => c.stop()))
  centers.length = 0
})

interface Wired {
  readonly center: NotificationCenter
  readonly world: InMemoryRecords
  readonly sent: (string | undefined)[]
  now: number
  roster: readonly NcAddonRosterEntry[]
  rosterDown: boolean
  rosterReads: number
}

function wire(withDoor: boolean): Wired {
  const world = makeNcRecords()
  const sent: (string | undefined)[] = []
  const wired: Wired = {
    world,
    sent,
    now: 1_000_000,
    rosterDown: false,
    rosterReads: 0,
    roster: [
      { id: 'agenda', name: 'Agenda' },
      { id: 'weather', name: 'Weather' },
    ],
    center: new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: world.records,
      logger: makeSilentLogger(),
      now: () => wired.now,
      pruneWindows: ncPruneWindowsPort(),
      dispatcher: {
        listTargets: async () => [
          { id: 'phone-ann', addonId: 'notifier', name: 'Phone', kind: 'push', enabled: true },
        ],
        send: async (input) => {
          sent.push(input.notification.title)
          return { success: true }
        },
        getMediaForOwner: async () => [],
        getDeviceName: async () => null,
      },
      ...(withDoor
        ? {
            raise: {
              describeArtifact: async () => null,
              listAddons: async () => {
                wired.rosterReads += 1
                if (wired.rosterDown) throw new Error('roster down')
                return wired.roster
              },
            },
          }
        : {}),
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      drainIntervalMs: 10,
      ruleReloadIntervalMs: 3_600_000,
    }),
  }
  centers.push(wired.center)
  return wired
}

const visit = Object.assign(
  {
    occurrenceKey: 'visit:42',
    recipients: [{ kind: 'target' as const, targetId: 'phone-ann' }],
    title: 'Visit at {{time}}',
    body: 'Bring the folder',
  },
  { callerAddonId: 'agenda' },
)

const rowsOf = (world: InMemoryRecords) => [...(ncTable(world, 'outbox')?.values() ?? [])]
const row = (world: InMemoryRecords) => rowsOf(world)[0]

describe('the centre serves notification-send', () => {
  it('has no door without the hub reads it needs', () => {
    expect(wire(false).center.buildSendProvider()).toBeNull()
  })

  it('a raise is queued and leaves with the addon words', async () => {
    const wired = wire(true)
    const answer = await wired.center.buildSendProvider()?.raise(visit)
    expect(answer?.results[0]?.status).toBe('queued')
    await wired.center.start({ evaluation: true })
    await vi.waitFor(() => expect(wired.sent).toEqual(['Visit at {{time}}']))
    expect(row(wired.world)).toMatchObject({ status: 'sent' })
  })

  it('a raise sent straight to a phone wears the face of the app it opens', async () => {
    const world = makeNcRecords()
    const faces: (string | undefined)[] = []
    const asked: unknown[] = []
    const center = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: world.records,
      logger: makeSilentLogger(),
      pruneWindows: ncPruneWindowsPort(),
      dispatcher: {
        listTargets: async () => [
          {
            id: 'phone-ann',
            addonId: 'notifier',
            name: 'Phone',
            kind: 'dominevo-app',
            enabled: true,
            liveGrant: true,
            ownerUserId: 'ann',
          },
        ],
        send: async (input) => {
          faces.push(input.notification.face?.name)
          return { success: true }
        },
        getMediaForOwner: async () => [],
        getDeviceName: async () => null,
      },
      raise: {
        describeArtifact: async () => null,
        listAddons: async () => [{ id: 'agenda', name: 'Agenda' }],
        appFace: async (...query) => {
          asked.push(query)
          return { id: 'face-1', name: 'Agenda', color: '#336699' }
        },
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      drainIntervalMs: 10,
      ruleReloadIntervalMs: 3_600_000,
    })
    centers.push(center)
    await center
      .buildSendProvider()
      ?.raise({ ...visit, open: { app: 'calendar', target: 'day:1' } })
    // Asked for when the raise is taken, before anything is sent.
    expect(asked).toEqual([['agenda', 'calendar', 'en']])
    await center.start({ evaluation: true })
    await vi.waitFor(() => expect(faces).toEqual(['Agenda']))
  })

  it('a row whose addon was removed is not sent once the removal is confirmed; one due before that still leaves', async () => {
    const wired = wire(true)
    const door = wired.center.buildSendProvider()
    const heldUntil = wired.now + 2 * RAISE_SOURCE_GONE_CONFIRM_MS
    await door?.raise(visit)
    await door?.raise({ ...visit, occurrenceKey: 'visit:43', title: 'Later', notBefore: heldUntil })
    wired.roster = [{ id: 'weather', name: 'Weather' }]
    // Past the few seconds one roster answer is shared for: the next question reads it again.
    wired.now += RAISE_ROSTER_FRESH_MS
    await wired.center.start({ evaluation: true })
    // The first read without the addon confirms nothing (an update looks the same): it leaves.
    await vi.waitFor(() => expect(wired.sent).toEqual(['Visit at {{time}}']))
    wired.now = heldUntil + 1
    await vi.waitFor(() =>
      expect(rowsOf(wired.world).find((stored) => stored['recordId'] === 'visit:43')).toMatchObject(
        { status: 'dead', lastError: RAISE_SOURCE_UNAVAILABLE },
      ),
    )
    expect(wired.sent).toEqual(['Visit at {{time}}'])
  })

  const HOUR_MS = 3_600_000
  const later = (wired: Wired) => ({
    ...visit,
    occurrenceKey: 'visit:43',
    title: 'Later',
    notBefore: wired.now + HOUR_MS,
  })
  const laterRow = (wired: Wired) =>
    rowsOf(wired.world).find((stored) => stored['recordId'] === 'visit:43')

  /** Let the drain tick watch the roster once more: past the watch interval, until it has read. */
  async function nextWatch(wired: Wired): Promise<void> {
    const before = wired.rosterReads
    wired.now += RAISE_ROSTER_WATCH_MS
    await vi.waitFor(() => expect(wired.rosterReads).toBeGreaterThan(before))
  }

  it('a row due an hour after its addon was removed is not sent: its first attempt finds the removal confirmed', async () => {
    const wired = wire(true)
    await wired.center.buildSendProvider()?.raise(later(wired))
    const dueAt = wired.now + HOUR_MS
    wired.roster = [{ id: 'weather', name: 'Weather' }]
    await wired.center.start({ evaluation: true })
    await nextWatch(wired)
    await nextWatch(wired)
    expect(laterRow(wired)).toMatchObject({ status: 'pending', attempts: 0 })
    wired.now = dueAt + 1
    await vi.waitFor(() =>
      expect(laterRow(wired)).toMatchObject({
        status: 'dead',
        attempts: 0,
        lastError: RAISE_SOURCE_UNAVAILABLE,
      }),
    )
    expect(wired.sent).toEqual([])
  })

  it('a roster that could not be read during the hour confirms nothing: the row is sent', async () => {
    const wired = wire(true)
    await wired.center.buildSendProvider()?.raise(later(wired))
    const dueAt = wired.now + HOUR_MS
    wired.roster = [{ id: 'weather', name: 'Weather' }]
    wired.rosterDown = true
    await wired.center.start({ evaluation: true })
    await nextWatch(wired)
    await nextWatch(wired)
    await nextWatch(wired)
    // The roster answers again as the row comes due: that is the first sighting, not a removal.
    wired.rosterDown = false
    wired.now = dueAt + 1
    await vi.waitFor(() => expect(wired.sent).toEqual(['Later']))
    expect(laterRow(wired)).toMatchObject({ status: 'sent' })
  })

  it('nothing raised, nothing read: the roster is watched only while a raised row waits', async () => {
    const wired = wire(true)
    await wired.center.start({ evaluation: true })
    for (let round = 0; round < 3; round += 1) {
      wired.now += RAISE_ROSTER_WATCH_MS
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    expect(wired.rosterReads).toBe(0)
    // A raised row that left is no longer watched for either.
    await wired.center.buildSendProvider()?.raise(visit)
    await vi.waitFor(() => expect(wired.sent).toEqual(['Visit at {{time}}']))
    const after = wired.rosterReads
    for (let round = 0; round < 3; round += 1) {
      wired.now += RAISE_ROSTER_WATCH_MS
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    expect(wired.rosterReads).toBe(after)
  })
})
