import { describe, expect, it } from 'vitest'
import {
  EventCategory,
  METHOD_ACCESS_MAP,
  METHOD_DEVICE_SELECTORS,
  OsdVirtualLayerSchema,
  osdManagerCapability,
} from '../index.js'

describe('osd-manager virtual layers contract', () => {
  it('serves the lines at the viewer tier, scoped by the camera the call names', () => {
    const read = osdManagerCapability.methods.getVirtualOsd
    expect(read.auth).toBe('protected')
    expect(read.kind).toBe('query')
    expect(read.input.safeParse({ deviceId: 1 }).success).toBe(true)
    expect(METHOD_ACCESS_MAP['osdManager.getVirtualOsd']?.access).toBe('view')
    expect(METHOD_ACCESS_MAP['osdManager.getVirtualOsd']?.role).toBe('device')
    expect(METHOD_ACCESS_MAP['osdManager.setVirtualLayer']?.role).toBe('admin')
    expect(METHOD_DEVICE_SELECTORS['osdManager.getVirtualOsd']).toBeDefined()
  })

  it('keeps the writes at the admin tier', () => {
    expect(osdManagerCapability.methods.setVirtualLayer.auth).toBe('admin')
    expect(osdManagerCapability.methods.removeVirtualLayer.auth).toBe('admin')
  })

  it('accepts only the nine viewer anchors', () => {
    const base = { id: 'a', source: { kind: 'static', text: 'x' } }
    expect(OsdVirtualLayerSchema.safeParse({ ...base, position: 'middle-center' }).success).toBe(
      true,
    )
    expect(OsdVirtualLayerSchema.safeParse({ ...base, position: 'center' }).success).toBe(false)
  })

  it('has its own change event category', () => {
    expect(EventCategory.OsdVirtualChanged).toBe('osd.virtual-changed')
  })
})
