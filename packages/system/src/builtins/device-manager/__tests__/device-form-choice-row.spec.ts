/**
 * The operator's choice of form (planning#1459) is the core's, and nothing a
 * provider says at register can take it back: the registration statement does
 * not name its column, so a re-register preserves it.
 */
import { DeviceType, type IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { DeviceRowStore, deviceRowBackendOf } from '../device-row-store.js'
import { makeSettingsStoreApi } from './settings-store-api.js'

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

const FORMS = {
  forms: [{ key: 'cover-1', type: DeviceType.Cover, label: 'Shutter' }],
  automatic: 'cover-1',
} as const

async function storeWithNode(): Promise<DeviceRowStore> {
  const api = await makeSettingsStoreApi()
  const store = new DeviceRowStore(deviceRowBackendOf(api.api), makeLogger())
  await store.upsert(
    {
      id: 1,
      addonId: 'addon-a',
      stableId: 'node-1',
      type: 'container',
      name: 'Node',
      location: null,
      disabled: false,
      parentDeviceId: null,
    },
    { registered: false },
  )
  return store
}

const REGISTER = {
  deviceId: 1,
  addonId: 'addon-a',
  stableId: 'node-1',
  type: 'container',
  name: 'Node',
  userNamed: false,
  locationId: null,
  disabled: false,
  parentDeviceId: null,
  registered: true,
  features: [],
  exportFingerprint: 'fp',
} as const

describe('the form choice on the device row', () => {
  it('is stored on the row and read back with the forms the provider declared', async () => {
    const store = await storeWithNode()
    await store.patch(1, { formChoice: 'cover-1', formOptions: FORMS })

    const meta = (await store.get(1))?.meta
    expect(meta?.formChoice).toBe('cover-1')
    expect(meta?.formOptions).toEqual(FORMS)
  })

  it('survives every register, whatever the provider says', async () => {
    const store = await storeWithNode()
    await store.patch(1, { formChoice: 'container', formOptions: FORMS })

    await store.upsertRegistration(REGISTER)
    await store.upsertRegistration({ ...REGISTER, type: 'cover', features: ['x'] })

    const meta = (await store.get(1))?.meta
    expect(meta?.formChoice).toBe('container')
    expect(meta?.formOptions).toEqual(FORMS)
  })

  it('a row without a choice reads as absent, never as an empty choice', async () => {
    const store = await storeWithNode()
    await store.upsertRegistration(REGISTER)
    const meta = (await store.get(1))?.meta
    expect(meta?.formChoice).toBeUndefined()
    expect(meta?.formOptions).toBeUndefined()
  })
})
