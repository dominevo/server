/**
 * planning#1256 side bug — a restart re-sent an open low tank.
 *
 * The slice is re-announced at boot, BEFORE the durable ledger has been read.
 * The cold mirror holds no row, and "a first observation of the BAD state
 * notifies" (alert-episode rule 2) raised the episode AGAIN under a fresh
 * `since` — a fresh outbox dedup id, so the phone heard the same low tank twice
 * a few minutes apart. D49: a one-shot event never gates on a read that has not
 * answered. The observation waits for the ledger and is judged against the row
 * it holds.
 */
import { describe, expect, it } from 'vitest'
import type { NcIncomingEvent } from '../../event-intake.js'
import type { NcAlertRow } from '../alert-episode.js'
import { parseConsumableSliceItem } from '../consumable-routing.js'
import { legacyConsumableSubject } from '../consumable-subject.js'
import { NcDeviceAlerts } from '../device-alerts.js'
import { NC_SUPPLY_HOLD_MS } from '../supply-band.js'

const VACUUM = 4385
const CLEAN = parseConsumableSliceItem({
  key: 'cleanWater',
  label: 'Clean water tank',
  level: null,
  status: 'low',
  kind: 'supply',
  form: 'tank',
})

interface Cold {
  readonly alerts: NcDeviceAlerts
  readonly sent: NcIncomingEvent[]
  /** What the durable store holds; visible only once `load()` ran. */
  readonly stored: Map<string, NcAlertRow>
  load(): void
  now: number
}

function cold(): Cold {
  const sent: NcIncomingEvent[] = []
  const mirror = new Map<string, NcAlertRow>()
  const stored = new Map<string, NcAlertRow>()
  let answered = false
  const c: Cold = {
    now: 10_000_000,
    sent,
    stored,
    load: () => {
      for (const [key, row] of stored) if (!mirror.has(key)) mirror.set(key, row)
      answered = true
    },
    alerts: new NcDeviceAlerts({
      emit: async (event) => {
        sent.push(event)
        return true
      },
      settings: () => ({
        batteryLowPercent: 20,
        renotifyMinutes: 720,
        notifyRecovery: true,
      }),
      consumableThresholds: () => [15],
      lookup: () => undefined,
      rulesVersion: () => 'v1',
      rows: {
        get: (subject) => mirror.get(subject),
        put: (row) => {
          mirror.set(row.subject, row)
        },
        all: () => [...mirror.values()],
        remove: async (subject) => {
          mirror.delete(subject)
        },
        answered: () => answered,
      },
      now: () => c.now,
    }),
  }
  return c
}

const settle = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0))

function observeHeld(c: Cold): void {
  c.alerts.observeConsumableItem(VACUUM, CLEAN)
  c.now += NC_SUPPLY_HOLD_MS
  c.alerts.observeConsumableItem(VACUUM, CLEAN)
}

describe('a low tank observed before the ledger has been read', () => {
  it('is not raised again when the ledger holds the open episode', async () => {
    const c = cold()
    const subject = legacyConsumableSubject(VACUUM, 'cleanWater')
    c.stored.set(subject, {
      subject,
      alerting: true,
      since: c.now - 600_000,
      lastNotifiedAt: c.now - 600_000,
      reminders: 0,
    })
    observeHeld(c)
    await settle()
    c.load()
    c.alerts.tick()
    await settle()
    expect(c.sent).toHaveLength(0)
  })

  it('is raised once, after the load, when the ledger holds nothing', async () => {
    const c = cold()
    observeHeld(c)
    await settle()
    expect(c.sent).toHaveLength(0)
    c.load()
    // Judged against the loaded ledger now: a change still has to hold.
    c.alerts.tick()
    c.now += NC_SUPPLY_HOLD_MS
    c.alerts.tick()
    await settle()
    expect(c.sent.map((e) => e.subject.systemEvent?.kind)).toEqual(['device-consumable-low'])
    c.now += NC_SUPPLY_HOLD_MS
    c.alerts.tick()
    await settle()
    expect(c.sent).toHaveLength(1)
  })
})
