/**
 * `addon.runner-failed` → the `addon-crash-loop` notification kind.
 *
 * The 2026-08-18 outage in one sentence: the D6 crash circuit-breaker did
 * exactly what it should (stopped respawning a runner that had crashed five
 * times in nine seconds) and told NOBODY. `/health` stayed 200 for the three
 * hours and fifteen minutes the fleet spent not recording.
 *
 * Three things are pinned here, because each of them has been the missing link
 * in a starved notification kind before:
 *   1. the intake TRANSLATES the bus category into the kind,
 *   2. the wiring SUBSCRIBES to that category (an intake case for a category
 *      nobody subscribes to is a kind that can never fire), and
 *   3. the catalog RESOLVES both keys in every shipped language (a missing key
 *      renders an empty notification).
 */
import { alertEpisodePayload, createEvent, EventCategory, type SystemEvent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NC_SYSTEM_EVENT_CATEGORIES } from '../../pipeline-analytics/runtime/wire-subscriptions.js'
import type { NcDeviceLookup } from '../device-directory.js'
import { incomingFromSystemEvent } from '../event-intake.js'
import { NC_LANGUAGES, NcTextCatalog } from '../text-catalog.js'

/** No device is involved — a runner is not a camera. */
const NO_DEVICES: NcDeviceLookup = () => undefined

const RUNNER_FAILED = createEvent(
  'addon.runner-failed',
  { type: 'core', id: 'recorder' },
  {
    runnerId: 'recorder',
    nodeId: 'hub',
    addonIds: ['recorder'],
    crashesInWindow: 5,
    windowMs: 60_000,
    exitCode: 1,
  },
)

describe('a runner the crash circuit-breaker gave up on', () => {
  it('becomes an addon-crash-loop system event, scoped to its node', () => {
    const incoming = incomingFromSystemEvent(RUNNER_FAILED, NO_DEVICES)
    expect(incoming?.subject.systemEvent).toMatchObject({
      kind: 'addon-crash-loop',
      // Its OWN subject family: a runner that will not come back is not the
      // same fact as the node going away, and sharing a dedup slot would let
      // one suppress the other.
      subject: 'addon-crash:hub:recorder',
      titleKey: 'system.addon-crash-loop.title',
      bodyKey: 'system.addon-crash-loop.body',
      textParams: { nodeId: 'hub', addons: 'recorder', count: '5' },
      nodeId: 'hub',
    })
    // No device: the rule engine must not be handed one it cannot justify.
    expect(incoming?.subject.systemEvent?.deviceId).toBeUndefined()
  })

  it('refuses a payload that cannot name the runner rather than guessing', () => {
    const malformed: SystemEvent = {
      ...RUNNER_FAILED,
      data: {
        nodeId: 'hub',
        addonIds: ['recorder'],
        crashesInWindow: 5,
        windowMs: 60_000,
      },
    }
    expect(incomingFromSystemEvent(malformed, NO_DEVICES)).toBeNull()
  })

  it('is a category the Notification Center actually subscribes to', () => {
    expect(NC_SYSTEM_EVENT_CATEGORIES).toContain(EventCategory.AddonRunnerFailed)
  })

  it('resolves a real sentence in every shipped language', () => {
    for (const language of NC_LANGUAGES) {
      const catalog = new NcTextCatalog({ language })
      const vars = { nodeId: 'hub', addons: 'recorder', count: '5' }
      const title = catalog.text({ key: 'system.addon-crash-loop.title', vars })
      const body = catalog.text({ key: 'system.addon-crash-loop.body', vars })
      expect(title.length).toBeGreaterThan(0)
      expect(body).toContain('recorder')
      expect(body).toContain('hub')
      expect(body).not.toContain('{{')
    }
  })

  it('names the block and carries the real cause from the payload', () => {
    const named: SystemEvent = {
      ...RUNNER_FAILED,
      data: {
        ...RUNNER_FAILED.data,
        runnerId: 'core-block-abc',
        addonIds: ['core-block-abc'],
        displayName: 'Programmazione TV',
        lastError: 'fetch failed',
      },
    }
    const params = incomingFromSystemEvent(named, NO_DEVICES)?.subject.systemEvent
    expect(params).toMatchObject({
      bodyKey: 'system.addon-crash-loop.bodyCause',
      textParams: { addons: 'Programmazione TV', cause: 'fetch failed' },
    })
    for (const language of NC_LANGUAGES) {
      const body = new NcTextCatalog({ language }).text({
        key: 'system.addon-crash-loop.bodyCause',
        vars: { nodeId: 'hub', addons: 'Programmazione TV', count: '5', cause: 'fetch failed' },
      })
      expect(body).toContain('Programmazione TV')
      expect(body).toContain('fetch failed')
      expect(body).not.toContain('{{')
    }
  })
})

/** The shared automation host and its automations: the same kind, words of their own. */
describe('what the shared automation host raises', () => {
  const raised = (notice: string, runnerId: string): SystemEvent => ({
    ...RUNNER_FAILED,
    data: {
      runnerId,
      nodeId: 'hub',
      addonIds: [runnerId],
      displayName: 'Porch',
      lastError: 'it could not start',
      notice,
    },
  })

  it.each([
    ['host-restarted', 'automation-host-answering', 'addon-crash:hub:automation-host-answering'],
    [
      'host-left-out',
      'automation-host-answering',
      'addon-crash:hub:automation-host-answering:left-out',
    ],
    ['automation-stopped', 'core-block-abc', 'addon-crash:hub:core-block-abc'],
  ])('%s reads as what happened, in every language', (notice, runnerId, subject) => {
    const event = incomingFromSystemEvent(raised(notice, runnerId), NO_DEVICES)?.subject.systemEvent
    expect(event).toMatchObject({
      kind: 'addon-crash-loop',
      subject,
      titleKey: `system.automation.${notice}.title`,
      bodyKey: `system.automation.${notice}.body`,
    })
    for (const language of NC_LANGUAGES) {
      const catalog = new NcTextCatalog({ language })
      const vars = event?.textParams ?? {}
      const body = catalog.text({ key: `system.automation.${notice}.body`, vars })
      expect(body.length).toBeGreaterThan(20)
      expect(body).not.toContain('{{')
      expect(body).not.toContain('system.')
    }
  })

  it.each([
    'automation-host-answering',
    'recorder',
  ])('a resolved alert of %s: only the host has words of its own', (sourceId) => {
    const resolved = createEvent(
      'alert.episode',
      { type: 'addon', id: 'alerts' },
      alertEpisodePayload(
        {
          id: `runner:hub:${sourceId}`,
          metadata: { episodeId: 'e1' },
          category: 'addon',
          severity: 'critical',
          status: 'dismissed',
          title: 'T',
          message: 'M',
          source: { type: 'core', id: sourceId },
          createdAt: 1,
          updatedAt: 2,
          read: false,
        },
        'resolved',
        3,
      ),
    )
    const own = sourceId === 'automation-host-answering'
    const key = own ? 'system.automation.host-answering' : 'system.alert-critical-resolved'
    expect(incomingFromSystemEvent(resolved, NO_DEVICES)?.subject.systemEvent).toMatchObject({
      titleKey: `${key}.title`,
      bodyKey: `${key}.body`,
    })
  })
})
