/** Which side of a link lists a stored automation, and which one side writes it (D1251). */
import {
  type LinkedTriggerSource,
  linkedTriggerActionValues,
  type TemplateInstance,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type LinkReads,
  linkDialogValue,
  parseLinkDialogKey,
  sideOps,
  sideRows,
  storedLinks,
  withoutSide,
} from '../link-sides'
import { EMPTY_DRAFT, withAdded, withEnabled, withRemoval } from '../trigger-draft'

const ME = 1
const OTHER = 2
const THIRD = 3

const fired = (deviceId: number): LinkedTriggerSource => ({
  kind: 'device-fired',
  deviceId,
  eventIds: ['PRESS'],
})

function link(
  blockId: string,
  targetDeviceId: number,
  sources: readonly number[],
  updatedAt = 10,
): TemplateInstance {
  return {
    blockId,
    name: blockId,
    enabled: true,
    updatedAt,
    templateId: 'builtin:linked-trigger',
    values: linkedTriggerActionValues({
      targetDeviceId,
      action: { actionId: 'switch.toggle' },
      sources: sources.map(fired),
    }),
  }
}

const COMMANDS_ME = link('in', ME, [OTHER])
const FIRED_BY_ME = link('out', OTHER, [ME, THIRD])
const ELSEWHERE = link('else', OTHER, [THIRD])
const READS: LinkReads = {
  deviceId: ME,
  commanding: [COMMANDS_ME],
  all: [COMMANDS_ME, FIRED_BY_ME, ELSEWHERE],
}

const blocksOf = (reads: LinkReads, side: 'target' | 'source') =>
  sideRows(reads, EMPTY_DRAFT, side)?.rows.map((r) => `${r.blockId}:${String(r.deviceId)}`)

describe('the rows of each side', () => {
  it('a device that is both ends of links lists each link on its own side, once', () => {
    expect(blocksOf(READS, 'target')).toEqual([`in:${String(OTHER)}`])
    expect(blocksOf(READS, 'source')).toEqual([`out:${String(ME)}`])
  })

  it('a side whose read has not answered is not empty, it is unanswered', () => {
    expect(sideRows({ ...READS, all: undefined }, EMPTY_DRAFT, 'source')).toBeNull()
    expect(sideRows({ ...READS, commanding: undefined }, EMPTY_DRAFT, 'target')).toBeNull()
    expect(blocksOf({ ...READS, all: undefined }, 'target')).toEqual([`in:${String(OTHER)}`])
  })

  it('a link that cannot be read is named on the device the hub says it commands, only', () => {
    const broken: TemplateInstance = {
      ...COMMANDS_ME,
      blockId: 'broken',
      name: 'Broken',
      values: {},
    }
    const reads: LinkReads = { deviceId: ME, commanding: [broken], all: [broken] }
    expect(sideRows(reads, EMPTY_DRAFT, 'target')?.unreadable.map((u) => u.name)).toEqual([
      'Broken',
    ])
    expect(sideRows(reads, EMPTY_DRAFT, 'source')).toEqual({ rows: [], unreadable: [] })
  })

  it('one block read twice is one block, in its newer read', () => {
    const newer = { ...COMMANDS_ME, updatedAt: 11 }
    expect(storedLinks({ ...READS, commanding: [newer] })[0]?.updatedAt).toBe(11)
    expect(storedLinks({ ...READS, all: [newer] })[0]?.updatedAt).toBe(11)
    expect(storedLinks(READS)).toHaveLength(3)
  })
})

describe('what each side writes', () => {
  const draft = [COMMANDS_ME, FIRED_BY_ME].reduce((d, i) => withEnabled(d, i, false), EMPTY_DRAFT)

  it('every change is written by exactly one side', () => {
    expect(sideOps(READS, draft, 'target')).toEqual([
      { kind: 'enable', blockId: 'in', enabled: false, expectedUpdatedAt: 10 },
    ])
    expect(sideOps(READS, draft, 'source')).toEqual([
      { kind: 'enable', blockId: 'out', enabled: false, expectedUpdatedAt: 10 },
    ])
  })

  it('one side saved or discarded leaves the changes of the other', () => {
    expect([...withoutSide(READS, draft, 'target').edited.keys()]).toEqual(['out'])
    expect([...withoutSide(READS, draft, 'source').edited.keys()]).toEqual(['in'])
  })

  it('an added link and a removal belong to the side of the device they command', () => {
    const { blockId: _in, ...toMe } = link('x', ME, [THIRD])
    const { blockId: _out, ...fromMe } = link('y', THIRD, [ME])
    const added = withAdded(withAdded(EMPTY_DRAFT, toMe), fromMe)
    expect(sideOps(READS, added, 'target').map((op) => op.kind)).toEqual(['create'])
    expect(sideOps(READS, added, 'source').map((op) => op.kind)).toEqual(['create'])
    const removed = withRemoval(EMPTY_DRAFT, FIRED_BY_ME, { kind: 'delete' })
    expect(sideOps(READS, removed, 'target')).toEqual([])
    expect(sideOps(READS, removed, 'source')).toEqual([
      { kind: 'delete', blockId: 'out', expectedUpdatedAt: 10 },
    ])
  })
})

describe('the dialog in the URL', () => {
  it('reads back what it wrote, for both sides, and nothing else', () => {
    for (const side of ['target', 'source'] as const) {
      for (const key of [
        { side, kind: 'add' },
        { side, kind: 'edit', rowKey: 'blk:7:fired' },
      ] as const) {
        expect(parseLinkDialogKey(linkDialogValue(key))).toEqual(key)
      }
    }
    // The address "Triggered by" had before the second side existed.
    expect(linkDialogValue({ side: 'target', kind: 'add' })).toBe('trigger:add')
    expect(parseLinkDialogKey('capLink:switch:x')).toBeNull()
    expect(parseLinkDialogKey(null)).toBeNull()
  })
})
