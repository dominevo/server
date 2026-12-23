/**
 * planning#1504: the notification centre serves the `notification-send` door and asks the
 * roster about a raised row before it sends it.
 *
 * Disarm: drop `raiseSourceGone` from the outbox the centre builds -> "a row whose addon was
 * removed" fails (the row is sent).
 */
import type { InMemoryRecords } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import type { NcAddonRosterEntry } from '../raise/addon-state.js'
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
  roster: readonly NcAddonRosterEntry[]
}

function wire(withDoor: boolean): Wired {
  const world = makeNcRecords()
  const sent: (string | undefined)[] = []
  const wired: Wired = {
    world,
    sent,
    roster: [
      { id: 'agenda', name: 'Agenda' },
      { id: 'weather', name: 'Weather' },
    ],
    center: new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: world.records,
      logger: makeSilentLogger(),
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
              listAddons: async () => wired.roster,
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

const row = (world: InMemoryRecords) => [...(ncTable(world, 'outbox')?.values() ?? [])][0]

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

  it('a row whose addon was removed since is not sent', async () => {
    const wired = wire(true)
    await wired.center.buildSendProvider()?.raise(visit)
    wired.roster = [{ id: 'weather', name: 'Weather' }]
    await wired.center.start({ evaluation: true })
    await vi.waitFor(() =>
      expect(row(wired.world)).toMatchObject({
        status: 'dead',
        lastError: RAISE_SOURCE_UNAVAILABLE,
      }),
    )
    expect(wired.sent).toEqual([])
  })
})
