/**
 * A grouped window of kinds the state summary has no section for (alerts)
 * is still titled: the burst is named after its rule, never `": 2"`.
 */
import { NcRuleInputSchema, NcRuleSchema, notificationBlocksClosed } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { groupWindowBlocks, groupWindowSubject } from '../group-window-summary.js'
import type { NcOutboxEntry } from '../outbox.js'
import { NC_SYSTEM_DEVICE_ID, type NcSystemEventSubject } from '../rule-engine.js'
import { NcTextCatalog } from '../text-catalog.js'

const RULE = NcRuleSchema.parse({
  ...NcRuleInputSchema.parse({
    name: 'Allarmi critici',
    delivery: 'system-event',
    conditions: { systemEvent: { kinds: ['alert-critical'] } },
    targets: [{ targetId: 'zentik-1' }],
  }),
  id: 'r',
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 1,
})

function alert(addon: string): NcOutboxEntry {
  return {
    id: `r:${addon}`,
    ruleId: 'r',
    targetId: 't',
    deviceId: NC_SYSTEM_DEVICE_ID,
    recordKind: 'system-event',
    recordId: `ev-${addon}`,
    trackId: 'x',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    payload: {
      ruleName: 'Allarmi critici',
      delivery: 'system-event',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: NC_SYSTEM_DEVICE_ID,
        className: 'system',
        zones: [],
        timestamp: 1_000,
        systemEvent: {
          kind: 'alert-critical',
          subject: `alert:install-held:${addon}`,
          title: `${addon} was not installed`,
          body: `The boot installer did not install ${addon}.`,
          data: {},
        },
      },
    },
  }
}

describe('a grouped window of section-less kinds', () => {
  it('is titled with the rule name and the count', () => {
    const subject = groupWindowSubject({
      rule: RULE,
      entries: [alert('@dominevo/addon-admin-ui'), alert('@dominevo/addon-post-analysis')],
      texts: new NcTextCatalog({ language: 'it' }),
      nowMs: 2_000,
      openedAt: 1_000,
      targetId: 't',
    })
    expect(subject?.systemEvent?.textParams?.['summarySection']).toBe('Allarmi critici')
    expect(subject?.systemEvent?.textParams?.['summaryCount']).toBe('2')
  })

  it('says on a closed phone what each one is, the ones that went wrong first', () => {
    const told = (entry: NcOutboxEntry, over: Partial<NcSystemEventSubject>): NcOutboxEntry => {
      const { subject } = entry.payload
      const { systemEvent } = subject
      if (systemEvent === undefined) throw new Error('not a system event')
      const next = { ...subject, systemEvent: { ...systemEvent, ...over } }
      return { ...entry, payload: { ...entry.payload, subject: next } }
    }
    const said = (
      kind: NcSystemEventSubject['kind'],
      message: string,
      severity?: string,
    ): Partial<NcSystemEventSubject> => ({
      kind,
      bodyKey: `system.${kind}.body`,
      textParams: { message },
      data: severity === undefined ? {} : { severity },
    })
    const blocks = groupWindowBlocks({
      rule: RULE,
      entries: [
        told(alert('a'), said('alert-critical-resolved', 'The disk has room again')),
        told(alert('b'), said('alert-error', 'A cable is loose', 'warning')),
        told(alert('c'), said('alert-critical', 'The disk is full', 'critical')),
        told(alert('d'), {
          kind: 'device-offline',
          bodyKey: 'system.device-offline.body',
          textParams: { deviceName: 'Barn door' },
          deviceId: 7,
        }),
      ],
      texts: new NcTextCatalog({ language: 'en' }),
      nowMs: 2_000,
      openedAt: 1_000,
      targetId: 't',
    })
    const lines = notificationBlocksClosed(blocks ?? []).body.split('\n')
    expect(lines).toEqual([
      expect.stringMatching(/^Barn door .*offline/),
      'The disk is full',
      'A cable is loose',
      'The disk has room again',
    ])
  })
})
