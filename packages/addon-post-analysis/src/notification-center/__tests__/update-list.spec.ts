/**
 * planning#1607: every message about updates lists them per NODE, drawn and in plain words. Built on
 * a grouped message seen live: three identical lines "• @scope/addon X → Y" that named no node, with
 * the lines of a server update run together with them.
 */
import {
  createEvent,
  NcRuleInputSchema,
  NcRuleSchema,
  notificationBlocksClosed,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { incomingFromAddonUpdates, incomingFromSystemEvent } from '../event-intake.js'
import { groupWindowBlocks, groupWindowSubject } from '../group-window-summary.js'
import type { NcOutboxEntry } from '../outbox.js'
import { NC_SYSTEM_DEVICE_ID, type NcSystemEventSubject } from '../rule-engine.js'
import { NcTextCatalog } from '../text-catalog.js'
import {
  latestUpdates,
  type NcUpdateFact,
  updateBlocks,
  updatesText,
  withPackageNames,
} from '../update-list.js'
import { rolloutMessageIncoming } from '../update-rollout-message.js'
import type { NcRolloutMessageRow, NcRolloutRow } from '../update-rollout-store.js'

const en = new NcTextCatalog({ language: 'en' })
const NAMES: Readonly<Record<string, string>> = {
  hub: 'Main',
  'agent-a': 'Attic',
  'agent-b': 'Barn',
}
const nameOf = (id: string): string | undefined => NAMES[id]
const ADDON = '@dominevo/addon-ai'

function available(target: 'addon' | 'server', nodeId: string): NcSystemEventSubject {
  const row = {
    packageName: target === 'addon' ? ADDON : '@dominevo/server',
    currentVersion: '0.1.104',
    latestVersion: '0.1.105',
  }
  const incoming = incomingFromSystemEvent(
    createEvent(
      'update.available',
      { type: 'core', id: 'updates' },
      { target, ...row, nodeId, packages: [{ ...row, nodeId }] },
    ),
    () => undefined,
    undefined,
    nameOf,
  )
  const system = incoming?.subject.systemEvent
  if (system === undefined) throw new Error('not taken in')
  return system
}

function entry(system: NcSystemEventSubject, index: number): NcOutboxEntry {
  return {
    id: `row-${String(index)}`,
    ruleId: 'r',
    targetId: 't',
    deviceId: NC_SYSTEM_DEVICE_ID,
    recordKind: 'system-event',
    recordId: `ev-${String(index)}`,
    trackId: 'x',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    payload: {
      ruleName: 'Updates',
      delivery: 'system-event',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: NC_SYSTEM_DEVICE_ID,
        className: 'system',
        zones: [],
        timestamp: 1_000,
        systemEvent: system,
      },
    },
  }
}

const RULE = NcRuleSchema.parse({
  ...NcRuleInputSchema.parse({
    name: 'Updates',
    delivery: 'system-event',
    conditions: { systemEvent: { kinds: ['addon-update-available'] } },
    targets: [{ targetId: 't' }],
  }),
  id: 'r',
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 1,
})

const burst = (systems: readonly NcSystemEventSubject[]) => ({
  rule: RULE,
  entries: systems.map(entry),
  texts: en,
  nowMs: 2_000,
  openedAt: 1_000,
  targetId: 't',
})

const listOf = (system: NcSystemEventSubject | undefined, texts = en) =>
  updateBlocks(texts, system?.updates ?? [])?.[0]?.sections
const textOf = (system: NcSystemEventSubject | undefined, texts = en) =>
  updatesText(texts, system?.updates ?? [])

describe('a grouped message about updates', () => {
  const input = burst([
    available('addon', 'agent-b'),
    available('addon', 'hub'),
    available('server', 'hub'),
    available('addon', 'agent-a'),
  ])

  it('the same package on three nodes stands under each node, the server first in its own', () => {
    const versions = '0.1.104 → 0.1.105'
    expect(groupWindowBlocks(input)?.[0]?.sections).toEqual([
      {
        title: 'Main',
        count: 2,
        rows: [
          { title: 'Server', value: versions, detail: 'available', tone: 'info' },
          { title: ADDON, value: versions, detail: 'available', tone: 'info' },
        ],
      },
      {
        title: 'Attic',
        count: 1,
        rows: [{ title: ADDON, value: versions, detail: 'available', tone: 'info' }],
      },
      {
        title: 'Barn',
        count: 1,
        rows: [{ title: ADDON, value: versions, detail: 'available', tone: 'info' }],
      },
    ])
  })

  it('the plain words have the same sections, every line with its bullet', () => {
    expect(groupWindowSubject(input)?.systemEvent?.textParams?.['summaryText']).toBe(
      [
        'Main:',
        '• Server 0.1.104 → 0.1.105 — available',
        `• ${ADDON} 0.1.104 → 0.1.105 — available`,
        'Attic:',
        `• ${ADDON} 0.1.104 → 0.1.105 — available`,
        'Barn:',
        `• ${ADDON} 0.1.104 → 0.1.105 — available`,
      ].join('\n'),
    )
  })

  it('the title counts the updates, not the messages', () => {
    const system = available('addon', 'hub')
    const second = { ...system.updates![0]!, packageName: '@dominevo/addon-auth' }
    const two = { ...system, updates: [...(system.updates ?? []), second] }
    const words = groupWindowSubject(burst([two, available('server', 'hub')]))?.systemEvent
    expect(words?.textParams?.['summaryCount']).toBe('3')
    expect(words?.textCount).toBe(3)
  })

  it('an update that was available and then landed is one row; others say which they are', () => {
    const landed = incomingFromAddonUpdates(
      { eventId: 'e', timestamp: 1, category: 'addon.updated', data: {} },
      [{ packageName: ADDON, fromVersion: '0.1.104', toVersion: '0.1.105', nodeId: 'hub' }],
      nameOf,
    )?.subject.systemEvent
    if (landed === undefined) throw new Error('not taken in')
    const sections = groupWindowBlocks(
      burst([available('addon', 'hub'), landed, available('server', 'hub')]),
    )?.[0]?.sections
    expect(sections).toMatchObject([
      {
        title: 'Available',
        rows: [{ title: 'Server', detail: 'Main, available', tone: 'info' }],
      },
      {
        title: 'Installed',
        rows: [{ title: ADDON, detail: 'Main, installed', tone: 'success' }],
      },
    ])
  })
})

describe('a failed update and the next one, on one node', () => {
  const fact = (over: Partial<NcUpdateFact>): NcUpdateFact => ({
    nodeId: 'hub',
    nodeName: 'Main',
    part: 'addon',
    packageName: ADDON,
    fromVersion: '1.0.0',
    toVersion: '1.1.0',
    outcome: 'available',
    ...over,
  })
  const failed = fact({ outcome: 'failed', failure: { reason: 'stopped', detail: 'disk full' } })
  const next = fact({ toVersion: '1.2.0' })
  const outcomes = (...facts: readonly NcUpdateFact[]) =>
    latestUpdates(facts).map(({ outcome, toVersion }) => `${outcome} ${String(toVersion)}`)

  it('both stand, whichever was said last, and both are listed', () => {
    expect(outcomes(failed, next)).toEqual(['failed 1.1.0', 'available 1.2.0'])
    expect(outcomes(next, failed)).toEqual(['available 1.2.0', 'failed 1.1.0'])
    expect(updateBlocks(en, [failed, next])?.[0]?.sections[0]).toMatchObject({
      count: 2,
      rows: [{ tone: 'danger' }, { value: '1.0.0 → 1.2.0', tone: 'info' }],
    })
  })

  it('said twice is one of each; an update that landed ends both', () => {
    expect(outcomes(failed, next, failed, next)).toEqual(['failed 1.1.0', 'available 1.2.0'])
    expect(outcomes(failed, next, fact({ outcome: 'installed' }))).toEqual(['installed 1.1.0'])
  })
})

describe('a single message about updates', () => {
  it('one update on one node is a list of one section', () => {
    const system = available('addon', 'agent-a')
    expect(listOf(system)).toEqual([
      {
        title: 'Attic',
        count: 1,
        rows: [{ title: ADDON, value: '0.1.104 → 0.1.105', detail: 'available', tone: 'info' }],
      },
    ])
    expect(textOf(system)).toBe(`Attic:\n• ${ADDON} 0.1.104 → 0.1.105 — available`)
    expect(system.bodyKey).toBe('system.addon-update-available.body')
    expect(available('server', 'hub').bodyKey).toBe('system.server-update-available.body.list')
  })

  it('a package that declares a readable name is listed under it', () => {
    const incoming = { subject: { systemEvent: available('addon', 'hub') } }
    const named = withPackageNames(incoming.subject.systemEvent, (name) =>
      name === ADDON ? 'AI' : undefined,
    )
    expect(textOf(named)).toBe('Main:\n• AI 0.1.104 → 0.1.105 — available')
  })

  const row = (over: Partial<NcRolloutRow>): NcRolloutRow => ({
    type: 'rollout',
    id: 'server:2.0.0',
    packageName: '@dominevo/server',
    toVersion: '2.0.0',
    startedAt: 1,
    lastActivityAt: 2,
    nodes: [],
    addons: [],
    ...over,
  })
  const said = (message: Partial<NcRolloutMessageRow> & { readonly rollout: NcRolloutRow }) =>
    rolloutMessageIncoming({ type: 'message', id: 'm', at: 5, silent: false, ...message }, nameOf)
      ?.subject.systemEvent

  it('a settled rollout: servers and addons per node, a failure with its reason', () => {
    const system = said({
      rollout: row({
        nodes: [
          { nodeId: 'agent-a', status: 'updated', since: 1, fromVersion: '1.9.0' },
          {
            nodeId: 'agent-b',
            status: 'failed',
            since: 1,
            fromVersion: '1.9.0',
            failure: { reason: 'other-version', runningVersion: '1.9.0' },
          },
          { nodeId: 'hub', status: 'updated', since: 1 },
        ],
        addons: [{ packageName: ADDON, fromVersion: '1.0.0', toVersion: '1.1.0', nodeId: 'hub' }],
      }),
    })
    expect(system?.bodyKey).toBe('system.server-updated.body.list')
    expect(listOf(system)).toEqual([
      {
        title: 'Main',
        count: 2,
        rows: [
          { title: 'Server', value: '→ 2.0.0', detail: 'installed', tone: 'success' },
          { title: ADDON, value: '1.0.0 → 1.1.0', detail: 'installed', tone: 'success' },
        ],
      },
      {
        title: 'Attic',
        count: 1,
        rows: [{ title: 'Server', value: '1.9.0 → 2.0.0', detail: 'installed', tone: 'success' }],
      },
      {
        title: 'Barn',
        count: 1,
        rows: [
          {
            title: 'Server',
            detail: 'failed: came back on 1.9.0',
            value: '1.9.0 → 2.0.0',
            brief: 'Server (Barn) not updated: came back on 1.9.0',
            tone: 'danger',
          },
        ],
      },
    ])
    expect(textOf(system)).toContain('Barn:\n• Server 1.9.0 → 2.0.0 — failed: came back on 1.9.0')
  })

  it('a failure on its own: the node, and what stopped it, on a closed phone too', () => {
    const system = said({
      rollout: row({}),
      failure: { reason: 'stopped', nodeId: 'agent-b', detail: 'disk full' },
    })
    expect(notificationBlocksClosed(updateBlocks(en, system?.updates ?? []) ?? []).body).toBe(
      'Server not updated: disk full',
    )
    expect(system?.bodyKey).toBe('system.update-failed.body.list')
    expect(textOf(system)).toBe('Barn:\n• Server → 2.0.0 — failed: disk full')
  })

  it('a step of the job that is no node: under the hub that ran it, by its name', () => {
    const system = said({
      rollout: row({}),
      failure: { reason: 'step', step: 'backup', detail: 'no space' },
    })
    expect(textOf(system)).toBe('Main:\n• Backup → 2.0.0 — failed: no space')
  })

  it('a rollout that then stopped says so in the list', () => {
    const system = said({
      rollout: row({
        nodes: [{ nodeId: 'hub', status: 'updated', since: 1 }],
        stopped: { step: 'addons', detail: 'registry unreachable' },
      }),
    })
    expect(textOf(system)).toBe(
      'Main:\n• Server → 2.0.0 — installed\n• Addons → 2.0.0 — failed: registry unreachable',
    )
  })
})
