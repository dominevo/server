import { createEvent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { incomingFromAddonUpdates, incomingFromSystemEvent } from '../event-intake.js'
import type { NcIncomingEvent } from '../event-intake.js'
import { NcNodeNames } from '../node-names.js'
import { NcTextCatalog } from '../text-catalog.js'
import { updateListParam } from '../update-list.js'

/**
 * planning#1360: every system notification about a node names it the way the
 * operator did ("Mac mini"), with the id as the fallback. The id stays in the
 * frozen params, `nodeId` and the dedup `subject`.
 */
const noDevices = (): undefined => undefined
const NAMES: Readonly<Record<string, string>> = {
  'agent-bbce9dde': 'Mac mini',
}
const nameOf = (id: string): string | undefined => NAMES[id]
const en = new NcTextCatalog({ language: 'en' })
const it_ = new NcTextCatalog({ language: 'it' })

type SystemSubject = NonNullable<NcIncomingEvent['subject']['systemEvent']>

function words(system: SystemSubject | undefined, catalog: NcTextCatalog = en): string {
  if (system === undefined) return ''
  const vars = { ...system.textParams, ...updateListParam(catalog, system.updates) }
  const count = system.textCount
  const lookup = (key: string | undefined) => ({
    key: key ?? '',
    vars,
    ...(count !== undefined ? { count } : {}),
  })
  return `${catalog.text(lookup(system.titleKey))} | ${catalog.text(lookup(system.bodyKey))}`
}

const marker = {
  kind: 'framework-update',
  requestedAt: 1_000,
  requestedBy: 'server-update: @dominevo/server@0.1.178',
  packageName: '@dominevo/server',
  fromVersion: '0.1.177',
  toVersion: '0.1.178',
  nodeId: 'agent-bbce9dde',
} as const

describe('node name in update notifications', () => {
  it('node-updating names the node, keeps the id in data and subject', () => {
    const incoming = incomingFromSystemEvent(
      createEvent('system.restarting', { type: 'core', id: 'u' }, marker),
      noDevices,
      undefined,
      nameOf,
    )
    const system = incoming?.subject.systemEvent
    expect(words(system)).toContain('Mac mini')
    expect(words(system)).not.toContain('agent-bbce9dde')
    expect(words(system, it_)).toContain('Mac mini')
    expect(system?.nodeId).toBe('agent-bbce9dde')
    expect(system?.subject).toBe('node-updating:agent-bbce9dde:0.1.178')
    expect(system?.textParams?.['nodeId']).toBe('agent-bbce9dde')
  })

  it('falls back to the id when the name is unknown', () => {
    const system = incomingFromSystemEvent(
      createEvent('system.restarting', { type: 'core', id: 'u' }, marker),
      noDevices,
      undefined,
      () => undefined,
    )?.subject.systemEvent
    expect(words(system)).toContain('agent-bbce9dde')
  })

  it('a plain restart and server-updated name the node', () => {
    const restart = incomingFromSystemEvent(
      createEvent(
        'system.restarting',
        { type: 'core', id: 'u' },
        {
          kind: 'manual',
          requestedAt: 5,
          requestedBy: 'server-update: manual restart',
          nodeId: 'agent-bbce9dde',
        },
      ),
      noDevices,
      undefined,
      nameOf,
    )?.subject.systemEvent
    expect(words(restart)).toContain('Mac mini')
    const updated = incomingFromSystemEvent(
      createEvent('system.restart-completed', { type: 'core', id: 'u' }, marker),
      noDevices,
      undefined,
      nameOf,
    )?.subject.systemEvent
    expect(words(updated)).toContain('Mac mini')
    expect(words(updated)).not.toContain('agent-bbce9dde')
    expect(words(updated, it_)).not.toContain('agent-bbce9dde')
    expect(updated?.subject).toBe('server-updated:agent-bbce9dde:0.1.178')
  })

  const available = (target: 'addon' | 'server' | 'wrapper') =>
    createEvent(
      'update.available',
      { type: 'core', id: 'u' },
      {
        target,
        wrapperKind: 'electron',
        releasedImage: true,
        packageName: '@dominevo/addon-x',
        currentVersion: '1',
        latestVersion: '2',
        nodeId: 'agent-bbce9dde',
        packages: [
          {
            packageName: '@dominevo/addon-x',
            currentVersion: '1',
            latestVersion: '2',
            nodeId: 'agent-bbce9dde',
          },
        ],
      },
    )

  it.each([
    'addon',
    'server',
    'wrapper',
  ] as const)('update available (%s) names the node', (target) => {
    const system = incomingFromSystemEvent(available(target), noDevices, undefined, nameOf)?.subject
      .systemEvent
    const text = words(system)
    expect(text).toContain('Mac mini')
    expect(text).not.toContain('agent-bbce9dde')
    expect(system?.nodeId).toBe('agent-bbce9dde')
    expect(system?.subject).toContain('agent-bbce9dde')
  })

  it('a completed addon update lists the node by name', () => {
    const system = incomingFromAddonUpdates(
      { eventId: 'e', timestamp: 1, category: 'addon.updated', data: {} },
      [
        {
          packageName: '@dominevo/addon-x',
          toVersion: '2',
          nodeId: 'agent-bbce9dde',
        },
      ],
      nameOf,
    )?.subject.systemEvent
    expect(words(system)).toContain('Mac mini:')
    expect(system?.subject).toContain('agent-bbce9dde')
  })
})

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('NcNodeNames (D49)', () => {
  const logger = { debug: (): void => undefined }
  it('serves the mirrored name synchronously, keeps it through a failed read', async () => {
    let now = 0
    let fail = false
    const names = new NcNodeNames({
      read: async () => {
        if (fail) throw new Error('boom')
        return {
          nodes: [{ id: 'a', isOnline: true, name: 'Mac mini' }],
          complete: true,
        }
      },
      logger,
      now: () => now,
    })
    expect(names.name('a')).toBeUndefined()
    names.refresh()
    await flush()
    expect(names.name('a')).toBe('Mac mini')
    fail = true
    now = 60_000
    names.refresh()
    await flush()
    expect(names.name('a')).toBe('Mac mini')
  })
})
