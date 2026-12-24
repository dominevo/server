/**
 * One contract, every kind (D1098). A kind either implements a piece or says why
 * it does not need it; and every kind whose record names a SOURCE device in
 * another record lists that record on the source ("Used by", or "Controls" for a
 * linked trigger, D1251) and removes it by
 * editing the owner — planned on a read taken at Save, so two consecutive saves
 * never write over each other and a stale list never resurrects a removed usage.
 */
import {
  CAP_CUSTOMIZE_CATALOG,
  type Composition,
  type CompositionSourceRef,
  LINKED_TRIGGER_TEMPLATE_ID,
  linkedTriggerActionParamsOf,
  linkedTriggerActionValues,
  type MediaCommandMap,
  type TemplateInstance,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { CUSTOMIZE_REGISTRY } from '../customize-registry'
import { CUSTOMIZE_KINDS, type CustomizeKind, gapsOf, reasonsOf } from '../customize-spec'
import {
  compositionEntries,
  planCompositionRemoval,
  USED_BY_KINDS,
  usedByKindOf,
  type UsedByEntry,
  type UsedByKind,
} from '../kinds/used-by-model'
import { planRemoteRemoval, remoteEntries } from '../kinds/used-by-remote'
import { type LinkReads, sideOps, sideRows } from '../triggers/link-sides'
import { withoutRow } from '../triggers/linked-triggers-model'
import { EMPTY_DRAFT, withRemoval } from '../triggers/trigger-draft'

const HOST: CompositionSourceRef = { addonId: 'x', stableId: 'host' }
const SRC: CompositionSourceRef = { addonId: 'x', stableId: 'src' }
const NEIGHBOUR: CompositionSourceRef = { addonId: 'x', stableId: 'other' }

function from(source: CompositionSourceRef, cap: string, fieldPath: string) {
  return { kind: 'from' as const, source, cap, fieldPath }
}

/** A stored composition in which SRC feeds exactly one usage of `kind`, beside a neighbour that must survive. */
const COMPOSITIONS: Readonly<Record<Exclude<UsedByKind, 'config-extension'>, Composition>> = {
  'field-override': {
    target: { kind: 'existing', device: HOST },
    features: [
      {
        kind: 'fields',
        cap: 'battery',
        fields: {
          level: from(SRC, 'battery', 'level'),
          mark: from(NEIGHBOUR, 'battery', 'level'),
        },
      },
    ],
  },
  'power-source': {
    target: { kind: 'existing', device: HOST },
    features: [
      {
        kind: 'fields',
        cap: 'power-source',
        customizeKind: 'power-source',
        fields: { switchOn: from(SRC, 'switch', 'on') },
      },
      {
        kind: 'fields',
        cap: 'battery',
        fields: { level: from(NEIGHBOUR, 'battery', 'level') },
      },
    ],
  },
  'lock-door-sensor': {
    target: { kind: 'existing', device: HOST },
    features: [
      {
        kind: 'fields',
        cap: 'lock',
        customizeKind: 'lock-door-sensor',
        fields: { doorOpen: from(SRC, 'contact', 'open') },
      },
      {
        kind: 'fields',
        cap: 'battery',
        fields: { level: from(NEIGHBOUR, 'battery', 'level') },
      },
    ],
  },
  'keyed-items': {
    target: { kind: 'existing', device: HOST },
    features: [
      {
        kind: 'fields',
        cap: 'consumables',
        fields: {},
        items: {
          filter: {
            label: 'Filter',
            fields: { 'status.value': from(SRC, 'x', 'y') },
          },
          brush: {
            label: 'Brush',
            fields: { 'status.value': from(NEIGHBOUR, 'x', 'y') },
          },
        },
      },
    ],
  },
  event: {
    target: { kind: 'existing', device: HOST },
    features: [
      {
        kind: 'fields',
        cap: 'doorbell',
        fields: { lastPressedAt: from(SRC, 'event-emitter', 'last') },
      },
      {
        kind: 'fields',
        cap: 'battery',
        fields: { level: from(NEIGHBOUR, 'battery', 'level') },
      },
    ],
  },
  'cap-link': {
    target: { kind: 'existing', device: HOST },
    features: [
      { kind: 'capLink', cap: 'ptz-control', linkId: 'ptz', source: SRC },
      {
        kind: 'fields',
        cap: 'battery',
        fields: { level: from(NEIGHBOUR, 'battery', 'level') },
      },
    ],
  },
}

const NAME = (): string => 'Owner'

function entriesOf(composition: Composition, kind: UsedByKind): readonly UsedByEntry[] {
  return compositionEntries(
    SRC,
    [{ blockId: 'b1', blockName: 'B', updatedAt: 1, composition }],
    CAP_CUSTOMIZE_CATALOG,
    NAME,
  ).filter((e) => e.kind === kind)
}

const SOURCE_ID = 7
const TRIGGER: TemplateInstance = {
  blockId: 't1',
  name: 'Trigger',
  enabled: true,
  updatedAt: 5,
  templateId: LINKED_TRIGGER_TEMPLATE_ID,
  values: linkedTriggerActionValues({
    targetDeviceId: 3,
    action: { actionId: 'switch.toggle' },
    sources: [
      { kind: 'device-fired', deviceId: SOURCE_ID },
      { kind: 'device-fired', deviceId: 8 },
    ],
  }),
}

describe.each(CUSTOMIZE_KINDS)('Customize kind %s', (kind: CustomizeKind) => {
  const spec = CUSTOMIZE_REGISTRY[kind]

  it('implements every piece, or says why it does not need it', () => {
    expect(gapsOf(spec)).toEqual([])
    for (const { reason } of reasonsOf(spec)) expect(reason.trim().length).toBeGreaterThan(20)
    if ('notNeeded' in spec.stamp) expect(spec.stamp.notNeeded.trim().length).toBeGreaterThan(20)
    else expect(spec.stamp).toHaveProperty('present.field')
  })

  it('has a linked side that is the Used by list, its own section or a stated reason', () => {
    if ('present' in spec.linkedSide) {
      expect(usedByKindOf(kind) || kind === 'linked-devices' || kind === 'triggered-by').toBe(true)
    } else if ('notNeeded' in spec.linkedSide) {
      expect(USED_BY_KINDS).not.toContain(kind)
      expect(spec.linkedSide.notNeeded.trim().length).toBeGreaterThan(20)
    } else {
      throw new Error(`${kind} declares a gap on its linked side`)
    }
  })
})

const COMPOSITION_KINDS = USED_BY_KINDS.flatMap(
  (k): readonly Exclude<UsedByKind, 'config-extension'>[] => (k === 'config-extension' ? [] : [k]),
)

describe.each(COMPOSITION_KINDS)('Used by: %s', (kind) => {
  const composition = COMPOSITIONS[kind]

  it('lists the owner that reads the source, and not the neighbour', () => {
    const entries = entriesOf(composition, kind)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ blockId: 'b1', ownerName: 'Owner' })
    expect(
      compositionEntries(
        NEIGHBOUR,
        [{ blockId: 'b1', blockName: 'B', updatedAt: 1, composition }],
        CAP_CUSTOMIZE_CATALOG,
        NAME,
      ).map((e) => e.key),
    ).not.toContain(entries[0]?.key)
  })

  it('removal edits the owner: the usage goes, the neighbour stays', () => {
    const keys = new Set(entriesOf(composition, kind).map((e) => e.key))
    const plan = planCompositionRemoval(SRC, composition, 'b1', CAP_CUSTOMIZE_CATALOG, keys)
    if (plan.kind !== 'update') throw new Error(`expected an update, got ${plan.kind}`)
    expect(entriesOf(plan.composition, kind)).toEqual([])
    expect(JSON.stringify(plan.composition)).toContain('other')
  })

  it("two consecutive saves: the second plans on the first one's result and writes nothing", () => {
    const keys = new Set(entriesOf(composition, kind).map((e) => e.key))
    const first = planCompositionRemoval(SRC, composition, 'b1', CAP_CUSTOMIZE_CATALOG, keys)
    if (first.kind !== 'update') throw new Error('expected an update')
    const second = planCompositionRemoval(SRC, first.composition, 'b1', CAP_CUSTOMIZE_CATALOG, keys)
    expect(second).toEqual({ kind: 'gone' })
  })

  it('a record left with nothing is deleted, never saved empty', () => {
    const only: Composition = {
      target: composition.target,
      features: composition.features.filter(
        (f) => JSON.stringify(f).includes('"src"') && !JSON.stringify(f).includes('other'),
      ),
    }
    if (only.features.length === 0) return
    const keys = new Set(entriesOf(only, kind).map((e) => e.key))
    expect(planCompositionRemoval(SRC, only, 'b1', CAP_CUSTOMIZE_CATALOG, keys).kind).toBe('delete')
  })
})

describe('Controls: triggered-by', () => {
  const reads = (deviceId: number, all: readonly TemplateInstance[]): LinkReads => ({
    deviceId,
    commanding: [],
    all,
  })
  /** What Save writes once the source drops its row from `stored`. */
  const opsAfterRemoval = (stored: TemplateInstance) => {
    const source = reads(SOURCE_ID, [stored])
    const draft = withRemoval(EMPTY_DRAFT, stored, withoutRow(stored, SOURCE_ID))
    return sideOps(source, draft, 'source')
  }

  it('is not in the Used by list: a link is listed once on its source', () => {
    expect(usedByKindOf('triggered-by')).toBe(false)
  })

  it('lists the trigger on each device that fires it, and on no other', () => {
    const rowsOf = (id: number) => sideRows(reads(id, [TRIGGER]), EMPTY_DRAFT, 'source')?.rows
    expect(rowsOf(SOURCE_ID)?.map((r) => r.blockId)).toEqual(['t1'])
    expect(rowsOf(8)?.map((r) => r.blockId)).toEqual(['t1'])
    expect(rowsOf(99)).toEqual([])
  })

  it('removal drops only this source, and deletes a trigger that watched only it', () => {
    const [op, ...rest] = opsAfterRemoval(TRIGGER)
    expect(rest).toEqual([])
    if (op?.kind !== 'update') throw new Error('expected an update')
    expect(linkedTriggerActionParamsOf(op.instance.values)?.sources).toEqual([
      { kind: 'device-fired', deviceId: 8 },
    ])
    const only: TemplateInstance = {
      ...TRIGGER,
      values: linkedTriggerActionValues({
        targetDeviceId: 3,
        action: { actionId: 'switch.toggle' },
        sources: [{ kind: 'device-fired', deviceId: SOURCE_ID }],
      }),
    }
    expect(opsAfterRemoval(only)).toEqual([{ kind: 'delete', blockId: 't1', expectedUpdatedAt: 5 }])
  })
})

describe('Used by: config-extension (a remote naming the source)', () => {
  const press = (deviceId: number): MediaCommandMap['roles'][string] => ({
    action: { kind: 'cap', deviceId, cap: 'switch', method: 'setOn' },
  })
  const REMOTE: MediaCommandMap = {
    power: 'auto',
    defaultTransmitterId: SOURCE_ID,
    irLibraryFile: null,
    roles: {
      power: press(SOURCE_ID),
      mute: press(SOURCE_ID),
      volumeUp: press(77),
    },
    customButtons: [],
    sources: [],
    stepDelayMs: 100,
  }

  it('lists the remote whose buttons or transmitter name the source, not one that does not', () => {
    const entries = remoteEntries(SOURCE_ID, [
      { deviceId: 40, name: 'Living TV', config: REMOTE },
      {
        deviceId: 41,
        name: 'Other',
        config: { ...REMOTE, defaultTransmitterId: null, roles: {} },
      },
    ])
    expect(entries).toEqual([
      expect.objectContaining({
        kind: 'config-extension',
        ownerName: 'Living TV',
        ownerDeviceId: 40,
        detail: 'power, mute, transmitter',
      }),
    ])
  })

  it('removal drops only what names the source; the other bindings stay', () => {
    const plan = planRemoteRemoval(REMOTE, SOURCE_ID)
    if (plan.kind !== 'update') throw new Error('expected an update')
    expect(Object.keys(plan.config.roles)).toEqual(['volumeUp'])
    expect(plan.config.defaultTransmitterId).toBeNull()
  })

  it('a second save on the written configuration is gone, never written over', () => {
    const plan = planRemoteRemoval(REMOTE, SOURCE_ID)
    if (plan.kind !== 'update') throw new Error('expected an update')
    expect(planRemoteRemoval(plan.config, SOURCE_ID)).toEqual({ kind: 'gone' })
  })
})
