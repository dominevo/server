/**
 * The notifier groups' answer to a device re-point (planning#1301): a phone folded into another
 * keeps its place in every group that names it, under the survivor's app target.
 */
import {
  appTargetId,
  type GroupMember,
  type IScopedLogger,
  NOTIFIER_GROUP_KIND,
  type Target,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createGroupDeviceHook } from '../group-device-hook.js'
import { createGroupQueue } from '../group-queue.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}
const FROM = 11
const TO = 22
const A = appTargetId(FROM)
const B = appTargetId(TO)
const MAIL = 'mail-1'

function group(id: string, members: readonly GroupMember[]): Target {
  return {
    id,
    name: id,
    kind: NOTIFIER_GROUP_KIND,
    addonId: 'core-notifier',
    enabled: true,
    config: { members, glyph: 'bell' },
  }
}

function harness(
  initial: readonly Target[],
  failList = false,
  onRead: (id: string, rows: Map<string, Target>) => void = () => undefined,
) {
  const rows = new Map(initial.map((t) => [t.id, t]))
  const writes: string[] = []
  const queue = createGroupQueue()
  const hook = createGroupDeviceHook({
    groups: {
      list: async () => {
        if (failList) throw new Error('store down')
        return [...rows.values()]
      },
      getById: async (id) => {
        onRead(id, rows)
        return rows.get(id) ?? null
      },
      upsert: async (t) => {
        writes.push(t.id)
        rows.set(t.id, t)
      },
    },
    writes: queue,
    logger,
  })
  return { hook, rows, writes, queue }
}

const input = { fromDeviceId: FROM, toDeviceId: TO, dryRun: false }

describe('group device hook', () => {
  it('does not bring back a group deleted since the list was read', async () => {
    const h = harness([group('g', [{ targetId: A }])], false, (id, rows) => rows.delete(id))
    expect(await h.hook.repointDeviceReferences(input)).toMatchObject({
      read: 'ok',
      references: [],
    })
    expect(h.rows.size).toBe(0)
  })

  it('waits for the write of the same group that is under way', async () => {
    const h = harness([group('g', [{ targetId: A }])])
    let finish: () => void = () => undefined
    const writing = h.queue('g', async () => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      h.rows.set('g', { ...group('g', [{ targetId: A }]), name: 'Renamed' })
    })
    const moved = h.hook.repointDeviceReferences(input)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(h.writes).toEqual([])
    finish()
    await Promise.all([writing, moved])
    expect(h.rows.get('g')?.name).toBe('Renamed')
  })

  it('replaces the phone in place, keeping its policy and the config beside the members', async () => {
    const { hook, rows } = harness([
      group('g', [{ targetId: A, minPriority: 3, throttleSec: 60 }, { targetId: MAIL }]),
    ])
    const out = await hook.repointDeviceReferences(input)
    expect(out.read).toBe('ok')
    expect(out.references.map((r) => r.outcome)).toEqual(['repointed'])
    expect(rows.get('g')?.config).toEqual({
      glyph: 'bell',
      members: [{ targetId: B, minPriority: 3, throttleSec: 60 }, { targetId: MAIL }],
    })
  })

  it('names the survivor once when a group holds both, and moves the fallback references', async () => {
    const { hook, rows } = harness([
      group('g', [
        { targetId: B, minPriority: 5 },
        { targetId: A, minPriority: 1 },
        { targetId: MAIL, onlyIfUndelivered: [A] },
      ]),
    ])
    const out = await hook.repointDeviceReferences(input)
    expect(out.references.map((r) => r.outcome)).toEqual(['merged'])
    expect(rows.get('g')?.config['members']).toEqual([
      { targetId: B, minPriority: 5 },
      { targetId: MAIL, onlyIfUndelivered: [B] },
    ])
  })

  it('a dry run reports and writes nothing', async () => {
    const { hook, writes } = harness([group('g', [{ targetId: A }])])
    const out = await hook.repointDeviceReferences({ ...input, dryRun: true })
    expect(out.references.map((r) => r.outcome)).toEqual(['would-repoint'])
    expect(writes).toEqual([])
  })

  it('refuses, writing nothing, when the move would put a fallback before its primary', async () => {
    const { hook, writes } = harness([
      group('g', [{ targetId: A }, { targetId: MAIL, onlyIfUndelivered: [A] }, { targetId: B }]),
    ])
    const out = await hook.repointDeviceReferences(input)
    expect(out.references.map((r) => r.outcome)).toEqual(['cannot-repoint'])
    expect(writes).toEqual([])
  })

  it('leaves a group that does not name the phone alone, and a second run changes nothing', async () => {
    const { hook, writes } = harness([
      group('other', [{ targetId: MAIL }]),
      group('g', [{ targetId: A }]),
    ])
    await hook.repointDeviceReferences(input)
    expect(writes).toEqual(['g'])
    const again = await hook.repointDeviceReferences(input)
    expect(again.references).toEqual([])
    expect(writes).toEqual(['g'])
  })

  it('a store that does not answer is a failed read, never an empty one', async () => {
    const { hook } = harness([], true)
    const out = await hook.repointDeviceReferences(input)
    expect(out.read).toBe('failed')
  })

  it('describes the groups that name the phone', async () => {
    const { hook } = harness([group('g', [{ targetId: A }]), group('h', [{ targetId: MAIL }])])
    const out = await hook.describeDeviceUse({ deviceId: FROM })
    expect(out.references.map((r) => [r.refId, r.effect])).toEqual([['g', 'kept']])
  })

  it('a selection moves only the groups it names', async () => {
    const { hook, writes } = harness([
      group('g', [{ targetId: A }]),
      group('own', [{ targetId: A }]),
    ])
    const out = await hook.repointDeviceReferences({
      ...input,
      only: {
        refs: [{ owner: 'core-notifier', kind: 'notification-rule', refId: 'g' }],
        recordedFor: 3,
      },
    })
    expect(out.references.map((r) => r.refId)).toEqual(['g'])
    expect(out.selected).toBe(true)
    expect(writes).toEqual(['g'])
  })
})
