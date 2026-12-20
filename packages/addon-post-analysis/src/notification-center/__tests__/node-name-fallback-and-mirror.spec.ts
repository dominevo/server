import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDispatcher } from '../dispatcher.js'
import { incomingFromSystemEvent } from '../event-intake.js'
import { NcNodeNames } from '../node-names.js'
import type { NcOutboxEntry } from '../outbox.js'
import { NcTextCatalog } from '../text-catalog.js'
import { createEvent } from '@dominevo/types'

/** planning#1360 review: the rescue for old rows, partial answers, a cold mirror. */
type Frozen = NonNullable<NcOutboxEntry['payload']['subject']['systemEvent']>

async function render(systemEvent: Frozen): Promise<string> {
  const sends: string[] = []
  const dispatcher = new NcDispatcher({
    logger: makeSilentLogger(),
    texts: new NcTextCatalog(),
    listTargets: async () => [
      { id: 't', addonId: 'n', name: 'Phone', kind: 'pushover', enabled: true },
    ],
    send: async (input) => {
      sends.push(`${input.notification.title} | ${input.notification.body}`)
      return { success: true }
    },
    getMediaForOwner: async () => [],
    getDeviceName: async () => 'x',
    getZoneNames: async () => [],
  })
  const entry: NcOutboxEntry = {
    id: 'r:1:t',
    ruleId: 'r',
    targetId: 't',
    deviceId: 1,
    recordKind: 'object-event',
    recordId: 'e',
    trackId: 'k',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    payload: {
      ruleName: 'R',
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: { deviceId: 1, className: 'system', zones: [], timestamp: 1, systemEvent },
    },
  }
  await dispatcher.deliver(entry)
  return sends[0] ?? ''
}

const OLD_ROWS: readonly { kind: Frozen['kind']; titleKey: string; bodyKey: string }[] = [
  {
    kind: 'node-updating',
    titleKey: 'system.node-updating.title',
    bodyKey: 'system.node-updating.body.plain',
  },
  {
    kind: 'node-restarting',
    titleKey: 'system.node-restarting.title',
    bodyKey: 'system.node-restarting.body',
  },
  {
    kind: 'server-updated',
    titleKey: 'system.server-updated.title',
    bodyKey: 'system.server-updated.body.plain',
  },
  {
    kind: 'server-update-available',
    titleKey: 'system.server-update-available.title',
    bodyKey: 'system.server-update-available.body.onNode',
  },
  {
    kind: 'addon-update-available',
    titleKey: 'system.addon-update-available.title.onNode',
    bodyKey: 'system.addon-update-available.body',
  },
  {
    kind: 'wrapper-update-available',
    titleKey: 'system.wrapper-update-available.title',
    bodyKey: 'system.wrapper-update-available.body.electron',
  },
]

describe('a row frozen before nodeName existed', () => {
  it.each(OLD_ROWS)('$kind renders the id, not a blank', async (row) => {
    const text = await render({
      kind: row.kind,
      subject: `node:agent-old`,
      titleKey: row.titleKey,
      bodyKey: row.bodyKey,
      textParams: {
        nodeId: 'agent-old',
        packageName: 'p',
        currentVersion: '1',
        latestVersion: '2',
      },
      textCount: 1,
      nodeId: 'agent-old',
      data: {},
    })
    expect(text).toContain('agent-old')
  })

  it('a frozen nodeName still wins over the id', async () => {
    const text = await render({
      kind: 'node-updating',
      subject: 'node:agent-old',
      titleKey: 'system.node-updating.title',
      bodyKey: 'system.node-updating.body.plain',
      textParams: { nodeId: 'agent-old', nodeName: 'Mac mini', packageName: 'p' },
      nodeId: 'agent-old',
      data: {},
    })
    expect(text).toContain('Mac mini')
    expect(text).not.toContain('agent-old')
  })
})

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const logger = { debug: (): void => undefined }

describe('NcNodeNames', () => {
  it('a partial answer keeps the names it did not list', async () => {
    let now = 0
    let answer = {
      nodes: [
        { id: 'a', isOnline: true, name: 'Mac mini' },
        { id: 'b', isOnline: true, name: 'Unraid' },
      ],
      complete: true,
    }
    const names = new NcNodeNames({ read: async () => answer, logger, now: () => now })
    names.refresh()
    await flush()
    answer = { nodes: [{ id: 'a', isOnline: true, name: 'Mac mini 2' }], complete: false }
    now = 60_000
    names.refresh()
    await flush()
    expect(names.name('a')).toBe('Mac mini 2')
    expect(names.name('b')).toBe('Unraid')
  })

  it('an event before the first read lands uses the id; the next one uses the name', async () => {
    const names = new NcNodeNames({
      read: async () => ({
        nodes: [{ id: 'agent-x', isOnline: true, name: 'Mac mini' }],
        complete: true,
      }),
      logger,
      now: () => 0,
    })
    const event = () =>
      createEvent(
        'system.restarting',
        { type: 'core', id: 'u' },
        {
          kind: 'manual',
          requestedAt: 5,
          requestedBy: 'server-update: manual restart',
          nodeId: 'agent-x',
        },
      )
    const intake = () =>
      incomingFromSystemEvent(
        event(),
        () => undefined,
        undefined,
        (id) => names.name(id),
      )?.subject.systemEvent?.textParams?.['nodeName']
    names.refresh()
    expect(intake()).toBe('agent-x')
    await flush()
    expect(intake()).toBe('Mac mini')
  })
})
