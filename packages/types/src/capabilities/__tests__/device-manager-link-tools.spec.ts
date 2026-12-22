/**
 * The camera-link tools an assistant sees (planning#1455): a read, and a bounded explicit-id write
 * with a preview. Nothing links by location or in bulk.
 */
import { describe, expect, it } from 'vitest'
import {
  deviceManagerCapability,
  LINK_PICK_LIMIT,
  LinkDevicesInputSchema,
} from '../device-manager.cap.js'

const methods = deviceManagerCapability.methods

describe('device-manager camera link tools', () => {
  it('reads a camera links and writes through a previewed explicit-id call', () => {
    expect(methods.getLinkedDevices.mcp).toMatchObject({
      tool: 'configure_get_camera_links',
      effect: 'read',
    })
    expect(methods.linkDevices.mcp).toMatchObject({
      tool: 'configure_link_devices',
      effect: 'write',
      preview: { method: 'previewLinkDevices' },
    })
  })

  it('is bounded and refuses a call that names nothing', () => {
    const many = Array.from({ length: LINK_PICK_LIMIT + 1 }, (_, i) => i + 1)
    expect(LinkDevicesInputSchema.safeParse({ cameraId: 1, add: many }).success).toBe(false)
    expect(LinkDevicesInputSchema.safeParse({ cameraId: 1 }).success).toBe(false)
    expect(LinkDevicesInputSchema.safeParse({ cameraId: 1, add: [2] }).success).toBe(true)
  })
})
