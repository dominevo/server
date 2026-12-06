/**
 * What an operator keeps for a climate about its window contacts (per-device
 * store, D865). The store here is a real in-memory device-store, so a removal
 * that forgot to touch it is visible.
 */
import { describe, expect, it, vi } from 'vitest'
import { CLIMATE_WINDOW_ALERT_MINUTES_DEFAULT, type IScopedLogger } from '@dominevo/types'
import {
  ClimateWindowService,
  type ClimateWindowStore,
  type ClimateWindowRow,
} from '../climate-window-service.js'

const CLIMATE = 100
const OTHER_CLIMATE = 101
const CONTACT_A = 200
const CONTACT_B = 201

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

function memoryStore(): ClimateWindowStore & { rows: Map<number, ClimateWindowRow> } {
  const rows = new Map<number, ClimateWindowRow>()
  return {
    rows,
    read: async (id) => rows.get(id) ?? {},
    write: async (id, patch) => {
      rows.set(id, Object.assign({}, rows.get(id), patch))
    },
    clear: async (id) => {
      rows.delete(id)
    },
    listAll: async () => new Map(rows),
  }
}

function service(store: ClimateWindowStore): ClimateWindowService {
  return new ClimateWindowService({ store, logger: logger() })
}

describe('ClimateWindowService', () => {
  it('reads the default minutes when none is stored', async () => {
    const svc = service(memoryStore())
    expect(await svc.getWindowAlertMinutes({ deviceId: CLIMATE })).toEqual({
      minutes: CLIMATE_WINDOW_ALERT_MINUTES_DEFAULT,
    })
  })

  it('stores and resolves two linked contacts', async () => {
    const svc = service(memoryStore())
    await svc.setWindowContacts({
      deviceId: CLIMATE,
      contactIds: [CONTACT_A, CONTACT_B, CONTACT_A],
    })
    expect(await svc.resolveLinkedDevices(CLIMATE)).toEqual([CONTACT_A, CONTACT_B])
    expect(await svc.resolveLinkedDevices(OTHER_CLIMATE)).toEqual([])
  })

  it('drops a contact on its device-removal tombstone', async () => {
    const store = memoryStore()
    const svc = service(store)
    await svc.setWindowContacts({ deviceId: CLIMATE, contactIds: [CONTACT_A, CONTACT_B] })
    await svc.setWindowContacts({ deviceId: OTHER_CLIMATE, contactIds: [CONTACT_A] })
    const counts = await svc.onDeviceRemoved(CONTACT_A)
    expect(await svc.resolveLinkedDevices(CLIMATE)).toEqual([CONTACT_B])
    expect(await svc.resolveLinkedDevices(OTHER_CLIMATE)).toEqual([])
    expect(counts).toEqual({ climateWindowContacts: 2 })
  })

  it("drops a climate's entry on its tombstone", async () => {
    const store = memoryStore()
    const svc = service(store)
    await svc.setWindowContacts({ deviceId: CLIMATE, contactIds: [CONTACT_A] })
    await svc.setWindowAlertMinutes({ deviceId: CLIMATE, minutes: 10 })
    const counts = await svc.onDeviceRemoved(CLIMATE)
    expect(store.rows.has(CLIMATE)).toBe(false)
    expect(counts).toEqual({ climateWindow: 1 })
  })

  it('keeps a stored minutes value across a contacts write', async () => {
    const svc = service(memoryStore())
    await svc.setWindowAlertMinutes({ deviceId: CLIMATE, minutes: 7 })
    await svc.setWindowContacts({ deviceId: CLIMATE, contactIds: [CONTACT_A] })
    expect(await svc.getWindowAlertMinutes({ deviceId: CLIMATE })).toEqual({ minutes: 7 })
  })
})

describe('ClimateWindowService.listDeviceData', () => {
  it('lists a climate entry and each contact still referenced, counted per list', async () => {
    const svc = service(memoryStore())
    await svc.setWindowContacts({ deviceId: CLIMATE, contactIds: [CONTACT_A, CONTACT_B] })
    await svc.setWindowContacts({ deviceId: OTHER_CLIMATE, contactIds: [CONTACT_A] })
    const entries = await svc.listDeviceData()
    expect(entries).toEqual(
      expect.arrayContaining([
        { store: 'climateWindow', deviceId: CLIMATE, count: 1 },
        { store: 'climateWindow', deviceId: OTHER_CLIMATE, count: 1 },
        { store: 'climateWindowContacts', deviceId: CONTACT_A, count: 2 },
        { store: 'climateWindowContacts', deviceId: CONTACT_B, count: 1 },
      ]),
    )
    expect(entries).toHaveLength(4)
  })
})
