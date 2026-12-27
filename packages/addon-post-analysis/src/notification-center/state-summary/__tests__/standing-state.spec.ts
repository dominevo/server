/** The open states as facts (planning#1667): a ledger that did not answer is `null`, never empty. */
import { describe, expect, it } from 'vitest'
import type { NcOpenAlert } from '../../alerts/open-alert.js'
import type { NcSystemEventSubject } from '../../rule-engine.js'
import { standingStateOf } from '../standing-state.js'
import type { NcStateItem, NcStateSectionId } from '../state-model.js'

const subject = (over: Partial<NcSystemEventSubject>): NcSystemEventSubject => ({
  kind: 'device-battery-low',
  subject: '',
  data: {},
  ...over,
})
const alerts: readonly NcOpenAlert[] = [
  {
    family: 'battery',
    since: 1,
    measured: true,
    subject: subject({ subject: 'battery:7', deviceId: 7 }),
  },
  {
    family: 'consumable',
    since: 2,
    measured: true,
    subject: subject({
      kind: 'device-consumable-low',
      subject: 'consumable@30:8:filter',
      deviceId: 8,
    }),
  },
]
const items: Partial<Record<NcStateSectionId, readonly NcStateItem[]>> = {
  nodes: [
    {
      section: 'nodes',
      params: {},
      since: 3,
      subject: subject({ kind: 'node-offline', subject: 'node:n2', nodeId: 'n2' }),
    },
    {
      section: 'nodes',
      params: {},
      since: 4,
      subject: subject({ kind: 'node-inference-unavailable', subject: 'x', nodeId: 'n3' }),
    },
  ],
  'addon-updates': [
    {
      section: 'addon-updates',
      params: {},
      since: 5,
      subject: subject({ kind: 'addon-update-available', subject: 'u' }),
      update: {
        nodeId: 'n2',
        nodeName: 'Two',
        part: 'addon',
        packageName: '@x/cameras',
        displayName: 'Cameras',
        toVersion: '1.2',
        outcome: 'available',
      },
    },
  ],
}
const standing = (silent: readonly NcStateSectionId[] = [], open: typeof alerts | null = alerts) =>
  standingStateOf({
    batteryLowPercent: 20,
    alerts: open,
    nowMs: 0,
    sources: {
      read: (section) =>
        silent.includes(section)
          ? { answered: false, reason: 'not read' }
          : { answered: true, items: items[section] ?? [] },
    },
  })

describe('standingStateOf', () => {
  it('gives each open state its subject and since when', () => {
    expect(standing()).toEqual({
      batteryLowPercent: 20,
      batteries: [{ deviceId: 7, since: 1 }],
      consumables: [{ deviceId: 8, key: 'filter', thresholdPercent: 30, since: 2 }],
      // A node without its analysis is on.
      nodesDown: [{ nodeId: 'n2', since: 3 }],
      updates: [{ name: 'Cameras', nodeId: 'n2', version: '1.2', failed: false, since: 5 }],
    })
  })

  it('says null for what did not answer, and only for that', () => {
    expect(standing([], null)).toMatchObject({ batteries: null, consumables: null })
    expect(standing(['nodes'])).toMatchObject({ nodesDown: null, updates: [{ name: 'Cameras' }] })
    // Half of the updates is not the updates.
    expect(standing(['updates']).updates).toBeNull()
  })
})
