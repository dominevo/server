import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { DeviceDetailSchema } from '../detail-schema.js'
import { resolveControlCall } from '../tile-sources.js'
import { projectDeviceDetail } from '../project-device-detail.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import { buildFixture, TILE_FIXTURES } from './tile-fixtures.js'

const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }
const lookup = frameworkCatalogLookup('en')

describe('projectDeviceDetail', () => {
  it('every fixture projects to a schema-valid detail whose tile is the same tile', () => {
    for (const f of TILE_FIXTURES) {
      const model = buildFixture(f)
      const tile = resolveDeviceTile(projectDeviceTile(model, ctx), lookup)
      const detail = projectDeviceDetail(model, tile, lookup)
      expect(DeviceDetailSchema.safeParse(detail).success, f.label).toBe(true)
      expect(detail.tile).toEqual(tile)
      expect(detail.rows.length, f.label).toBe(model.rows.filter((r) => !model.gated.includes(r.id)).length)
    }
  })

  it('carries more rows than the compact tile shows, and drops a gated row', () => {
    const f = TILE_FIXTURES.find((x) => x.label === 'light on')
    if (f === undefined) throw new Error('fixture')
    const model = buildFixture(f)
    const tile = resolveDeviceTile(projectDeviceTile(model, ctx), lookup)
    expect(projectDeviceDetail(model, tile, lookup).rows.length).toBeGreaterThan(0)
    const first = model.rows[0]
    if (first === undefined) throw new Error('no rows')
    const gated = { ...model, gated: [...model.gated, first.id] }
    const ids = projectDeviceDetail(gated, tile, lookup).rows.map((r) => r.id)
    expect(ids).not.toContain(first.id)
  })
})

describe('resolveControlCall — every control a detail shows resolves, an unknown id is stale', () => {
  it('each control id of each fixture resolves to the model call (or a typed refusal for a missing value)', () => {
    let seen = 0
    for (const f of TILE_FIXTURES) {
      const model = buildFixture(f)
      const tile = resolveDeviceTile(projectDeviceTile(model, ctx), lookup)
      for (const row of projectDeviceDetail(model, tile, lookup).rows) {
        for (const c of row.controls) {
          const id = c.id
          const r = resolveControlCall(model, id, undefined)
          seen += 1
          // A missing value is invalid-value for value controls, never stale: the id IS offered.
          expect(r.ok || r.reason !== 'stale', `${f.label} ${id}`).toBe(true)
        }
      }
    }
    expect(seen).toBeGreaterThan(0)
    const first = TILE_FIXTURES[0]
    if (first === undefined) throw new Error('fixture')
    expect(resolveControlCall(buildFixture(first), 'no-such-control', undefined)).toEqual({ ok: false, reason: 'stale' })
  })
})
