/**
 * The MCP resolves a target's instance kind from what the REAL instance door describes
 * (`buildNotificationTargetInstances`), not from a hand-written fixture, so the ids the fixture spells
 * and the ids production serves cannot drift apart again (planning#1030).
 */
import {
  buildNotificationTargetInstances,
  makeInMemoryRecords,
  notificationTargetKinds,
  type IScopedLogger,
  type TargetKind,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { upsertNotificationTarget } from '../mcp/configure-notifiers.js'
import { ADDRESSES, dryRunOf, gatedHub, writes } from './configure-fixtures.js'

const silent: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
  withTags: () => silent,
}

function descriptor(kind: string): TargetKind {
  return {
    kind,
    label: kind,
    icon: kind,
    addonId: 'notifiers',
    supportsDiscovery: false,
    configSchema: {
      sections: [
        { id: kind, title: kind, fields: [{ type: 'text', key: 'target', label: 'Target' }] },
      ],
    },
    caps: {
      attachments: { mediaTypes: [], mode: 'url', max: 0 },
      actions: 0,
      actionIcons: false,
      levels: [],
      format: ['text'],
      clickUrl: false,
      sound: false,
      ttl: false,
      bodyMaxLen: 4096,
    },
  }
}

const KINDS = ['webhook', 'ntfy', 'telegram']

async function realDoor() {
  const memory = makeInMemoryRecords('notifiers')
  const descriptors = KINDS.map(descriptor)
  const kinds = notificationTargetKinds(descriptors)
  await memory.records.declare(kinds)
  let seq = 0
  return buildNotificationTargetInstances(
    memory.records,
    { descriptors, kinds, mintId: () => `t-${++seq}`, canProbe: () => false },
    { logger: silent, breakGlassAdmin: async () => null },
  )
}

describe('configure_notification_target_upsert on the real instance door', () => {
  it.each(KINDS)('creates a %s target under a kind the real door accepts', async (kind) => {
    const door = await realDoor()
    const hub = gatedHub({
      'notificationOutput.listTargetKinds': KINDS.map((k) => ({
        kind: k,
        label: k,
        addonId: 'notifiers',
        configSchema: descriptor(k).configSchema,
      })),
      'integrationInstances.describe': await door.describe(),
      'capabilities.getCapability': { providers: ['notifiers'] },
      'integrationInstances.listInstances': [],
      'integrationInstances.createInstance': { id: 'new-1' },
      'localNetwork.getAddresses': ADDRESSES,
    })
    const args = { kind, name: 'Target', config: { target: 'x' } }
    const dry = dryRunOf(await upsertNotificationTarget(hub.ctx, args, undefined))
    await upsertNotificationTarget(hub.ctx, args, dry.token)
    const input = writes(hub.calls)[0]?.input
    const sentKind =
      typeof input === 'object' && input !== null && 'kind' in input ? input.kind : undefined
    expect(sentKind).toBe(kind)
    if (typeof sentKind !== 'string') return
    // The kind the MCP sent is one the real door creates an instance of.
    const created = await door.createInstance({
      name: 'Target',
      kind: sentKind,
      caller: { userId: 'root', isAdmin: true },
    })
    expect(created.id).toBeTruthy()
  })
})
