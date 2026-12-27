/**
 * What a control's question becomes where nobody can be asked (planning#1422): the levels of a
 * widget, a detail row in one, and the row of a tile. A garage, a gate and a door do not move at one tap there.
 */
import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { type WidgetNode, widgetNodeChildren } from '../../../schemas/widget-design.js'
import { coverAsksBeforeMoving } from '../../cover-asks.js'
import { DeviceFeature, DeviceRole, DeviceType } from '../../device-type.js'
import { buildHeroModel } from '../../hero/build-hero-model.js'
import type { DetailRow, DeviceDetail } from '../detail-schema.js'
import { projectDeviceDesign } from '../project-device-design.js'
import { projectDeviceDetail } from '../project-device-detail.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import { controlAskOf } from '../tile-confirm.js'
import { tileIdentityOf } from '../tile-identity.js'
import { projectRowActions } from '../tile-row-actions.js'
import { tileGuarded, tileNotificationDefault } from '../tile-sources.js'
import { buildFixture, TILE_FIXTURES } from './tile-fixtures.js'

const lookup = frameworkCatalogLookup('en')
const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }
const ref = { kind: 'device', deviceId: 7 }

const coverModel = (role: string | null, state: string) =>
  buildHeroModel({
    device: { id: 7, type: DeviceType.Cover, role, name: 'Dev', online: true },
    caps: ['cover'],
    features: [
      DeviceFeature.CoverPositionable,
      DeviceFeature.CoverStoppable,
      DeviceFeature.CoverTilt,
    ],
    slices: {
      cover: { state, position: state === 'closed' ? 0 : 60, tiltPosition: 30, lastChangedAt: 0 },
    },
    now: 5,
    remoteCommands: null,
    access: { canActuate: true },
  })

const detailOf = (role: string | null, state = 'open'): DeviceDetail => {
  const model = coverModel(role, state)
  return projectDeviceDetail(
    model,
    resolveDeviceTile(projectDeviceTile(model, ctx), lookup),
    lookup,
  )
}
const designOf = (detail: DeviceDetail) =>
  projectDeviceDesign({ deviceId: 7, detail, wired: new Set(), partIds: [], lookup })

const nodesOf = (node: WidgetNode): readonly WidgetNode[] => [
  node,
  ...widgetNodeChildren(node).flatMap(nodesOf),
]

const GUARDED = [DeviceRole.CoverGarage, DeviceRole.CoverGate, DeviceRole.CoverDoor]
const FREE = [null, DeviceRole.CoverShutter, DeviceRole.CoverBlind, DeviceRole.CoverCurtain]

describe('the levels of a cover in a widget', () => {
  it.each(GUARDED)('%s: open and close open the device on their question, stop runs', (role) => {
    for (const state of ['open', 'closed', 'opening']) {
      const { commands } = designOf(detailOf(role, state))
      expect(commands['primary.cover.open'], state).toEqual({
        ref,
        action: 'device.open',
        confirm: 'garage-open',
      })
      expect(commands['primary.cover.close'], state).toEqual({
        ref,
        action: 'device.open',
        confirm: 'garage-close',
      })
      expect(commands['primary.cover.stop'], state).toEqual({
        ref,
        action: 'control:cover.stop',
        guarded: true,
      })
    }
  })

  it.each(
    GUARDED.flatMap((role) =>
      (['s', 'm', 'l', 'row'] as const).map((size) => [role, size] as const),
    ),
  )('%s, level %s: the position is read, never moved', (role, size) => {
    const { controls, design } = designOf(detailOf(role))
    expect(controls).toEqual({})
    const tree = design.sizes[size]
    if (tree === undefined) throw new Error(`no ${size}`)
    const nodes = nodesOf(tree)
    expect(nodes.filter((n) => n.kind === 'controls')).toEqual([])
    expect(
      nodes.filter((n) => n.kind === 'value' && n.bind === 'tile.secondary.position.value'),
    ).toHaveLength(1)
  })

  it.each(FREE)('%s moves at one tap', (role) => {
    const { commands, controls } = designOf(detailOf(role))
    for (const id of ['open', 'stop', 'close']) {
      expect(commands[`primary.cover.${id}`]).toEqual({ ref, action: `control:cover.${id}` })
    }
    expect(controls['extra.position']).toMatchObject({ command: { ref, action: 'setPosition' } })
  })
})

describe('what a garage, a gate and a door share', () => {
  const roles = [...GUARDED, ...FREE]
  it.each(
    roles,
  )('%s: one list says who asks, who is guarded and who is in a notification', (role) => {
    const identity = tileIdentityOf(DeviceType.Cover, role)
    const asks = GUARDED.some((r) => r === role)
    expect(coverAsksBeforeMoving(role)).toBe(asks)
    expect(tileGuarded(identity)).toBe(asks)
    expect(tileNotificationDefault(identity)).toBe(asks)
  })
})

describe('a detail row in a widget', () => {
  const withAction = (confirm: string | null): DeviceDetail => {
    const detail = detailOf(null)
    const label = { key: 'k', params: {}, text: 'Go' }
    const rows: readonly DetailRow[] = [
      {
        id: 'x',
        icon: 'square',
        label: null,
        status: null,
        pills: [],
        controls: [
          { kind: 'action', id: 'x.go', label, icon: 'square', emphasis: 'normal', confirm },
        ],
      },
    ]
    return { ...detail, tile: { ...detail.tile, kind: 'control', role: 'number' }, rows }
  }
  const commandOf = (confirm: string | null) => designOf(withAction(confirm)).commands['row.x.go']

  it.each([
    'press',
    'install',
    'off-while-running',
    'a-word-of-tomorrow',
  ])('a question with no tile word (%s) opens the device, it never runs', (word) => {
    expect(commandOf(word)).toEqual({ ref, action: 'device.open' })
  })
  it('a tile word travels, and no question runs', () => {
    expect(commandOf('unlock')).toEqual({ ref, action: 'device.open', confirm: 'unlock' })
    expect(commandOf(null)).toEqual({ ref, action: 'control:x.go' })
  })
})

describe('the row of a tile', () => {
  const coverRow = (role: string, state: string) => {
    const model = coverModel(role, state)
    const tile = projectDeviceTile(model, ctx)
    return (tile.rowActions ?? []).flatMap((u) =>
      u.parts.flatMap((p) =>
        p.type === 'action' && p.command.via === 'run' ? [[p.command.action, p.confirm]] : [],
      ),
    )
  }
  it.each(GUARDED)('%s: open and close ask, stop does not', (role) => {
    expect(coverRow(role, 'open')).toEqual([
      ['open', 'garage-open'],
      ['stop', null],
      ['close', 'garage-close'],
    ])
  })
  it.each([DeviceRole.CoverShutter, DeviceRole.CoverWindow])('%s: nothing asks', (role) => {
    expect(coverRow(role, 'open').map(([, confirm]) => confirm)).toEqual([null, null, null])
  })

  const latchOf = (confirm: 'press' | 'unlock') => {
    const f = TILE_FIXTURES.find((x) => x.label === 'lock locked')
    if (f === undefined) throw new Error('fixture')
    const model = buildFixture({ ...f, features: [DeviceFeature.LockOpen] })
    const asking = {
      ...model,
      rows: model.rows.map((r) => ({
        ...r,
        controls: r.controls.map((c) =>
          c.kind === 'action' && c.action.id === 'lock.open'
            ? { ...c, action: { ...c.action, confirm } }
            : c,
        ),
      })),
    }
    const identity = tileIdentityOf(model.type, model.role)
    const units = projectRowActions({
      model: asking,
      identity,
      state: 'locked',
      look: null,
      choice: null,
    })
    return units.find((u) => u.id === 'latch')?.parts[0]
  }
  it('a question with no tile word opens the device from a row too', () => {
    expect(latchOf('unlock')).toMatchObject({ confirm: 'unlock', needsInput: false })
    expect(latchOf('press')).toMatchObject({ confirm: null, needsInput: true })
  })
})

describe('the way out of an armed panel', () => {
  const panel = { kind: 'alarm', role: 'alarm' } as const

  it('asks as the main action of its tile does, although the control names no question', () => {
    expect(controlAskOf(panel, 'alarm.disarm', null)).toEqual({
      confirm: 'disarm',
      opensDevice: false,
    })
  })

  it('leaves arming, and a control of another kind of device, as they are', () => {
    const runs = { confirm: null, opensDevice: false }
    expect(controlAskOf(panel, 'alarm.arm.away', null)).toEqual(runs)
    expect(controlAskOf({ kind: 'cover', role: 'garage' }, 'cover.stop', null)).toEqual(runs)
  })
})
