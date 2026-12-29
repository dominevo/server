import { describe, it, expect } from 'vitest'
import {
  NcMediaPolicySchema,
  NcRulePatchSchema,
  NcLinkedCameraModeSchema,
} from '../notification-rules.cap.js'

describe('media.linkedCameras', () => {
  it('accepts mosaic and each', () => {
    expect(NcMediaPolicySchema.parse({ linkedCameras: 'each' }).linkedCameras).toBe('each')
    expect(NcLinkedCameraModeSchema.options).toEqual(['mosaic', 'each'])
  })

  it('stays ABSENT when not sent — the default is applied in code, never materialised', () => {
    expect(NcMediaPolicySchema.parse({ image: 'clean' }).linkedCameras).toBeUndefined()
    const patch = NcRulePatchSchema.parse({ media: { image: 'clean' } })
    expect(patch.media?.linkedCameras).toBeUndefined()
  })

  it('rejects an unknown mode', () => {
    expect(() => NcMediaPolicySchema.parse({ linkedCameras: 'grid' })).toThrow()
  })
})

describe('media.wakeSleepingCamera', () => {
  it('parses a boolean and stays ABSENT when not sent', () => {
    expect(NcMediaPolicySchema.parse({ wakeSleepingCamera: false }).wakeSleepingCamera).toBe(false)
    expect(NcMediaPolicySchema.parse({ image: 'clean' }).wakeSleepingCamera).toBeUndefined()
    const patch = NcRulePatchSchema.parse({ media: { image: 'clean' } })
    expect(patch.media?.wakeSleepingCamera).toBeUndefined()
  })
})

describe('media.primaryCameras', () => {
  it('holds one camera per device, by number', () => {
    const media = NcMediaPolicySchema.parse({ primaryCameras: [{ deviceId: 7, cameraId: 12 }] })
    expect(media.primaryCameras).toEqual([{ deviceId: 7, cameraId: 12 }])
    expect(() =>
      NcMediaPolicySchema.parse({ primaryCameras: [{ deviceId: 7, cameraId: 0 }] }),
    ).toThrow()
  })

  it('stays ABSENT on a patch that does not name it, and an empty list survives to clear it', () => {
    expect(
      NcRulePatchSchema.parse({ media: { image: 'clean' } }).media?.primaryCameras,
    ).toBeUndefined()
    expect(
      NcRulePatchSchema.parse({ media: { primaryCameras: [] } }).media?.primaryCameras,
    ).toEqual([])
  })
})
