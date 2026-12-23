/**
 * The `tileChoice` column (planning#1420) is an additive nullable JSON column: a database written
 * before it existed gets it in place when the collection is declared again, loses no row, and the
 * choice then round-trips through the real row codec.
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SqliteSettingsBackend } from '../../sqlite-storage/sqlite-settings-backend.js'
import {
  DEVICE_ROWS_COLLECTION,
  DEVICE_ROWS_COLUMNS,
  decodeDeviceRow,
} from '../device-row-store.js'

const tmpDirs: string[] = []
afterEach(async () => {
  for (const d of tmpDirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})

const BEFORE = DEVICE_ROWS_COLUMNS.filter((c) => c.name !== 'tileChoice')

describe('the tileChoice column on an existing devices database', () => {
  it('is added in place, keeps every existing row and holds a choice that reads back', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tile-choice-col-'))
    tmpDirs.push(dir)
    const file = path.join(dir, 'devices.db')
    const old = new SqliteSettingsBackend(file)
    await old.initialize()
    await old.declareCollection({ collection: DEVICE_ROWS_COLLECTION, columns: BEFORE })
    await old.insert({
      collection: DEVICE_ROWS_COLLECTION,
      record: {
        id: '7',
        data: { deviceId: 7, addonId: 'a', stableId: 's', type: 'switch', name: 'Marker 7' },
      },
    })

    const reopened = new SqliteSettingsBackend(file)
    await reopened.initialize()
    await reopened.declareCollection({
      collection: DEVICE_ROWS_COLLECTION,
      columns: DEVICE_ROWS_COLUMNS,
    })

    const [kept] = await reopened.query({ collection: DEVICE_ROWS_COLLECTION })
    expect(kept?.data['name']).toBe('Marker 7')
    expect(decodeDeviceRow(kept?.data ?? {})?.meta.tileChoice).toBeUndefined()

    await reopened.insert({
      collection: DEVICE_ROWS_COLLECTION,
      record: {
        id: '8',
        data: {
          deviceId: 8,
          addonId: 'a',
          stableId: 't',
          type: 'switch',
          name: 'Marker 8',
          tileChoice: { primaryValue: 'measurement:power' },
        },
      },
    })
    const rows = await reopened.query({ collection: DEVICE_ROWS_COLLECTION })
    const eight = rows.find((r) => r.id === '8')
    expect(decodeDeviceRow(eight?.data ?? {})?.meta.tileChoice).toEqual({
      primaryValue: 'measurement:power',
    })
  })
})
