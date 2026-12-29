/** The cluster settings of a notification about several cameras (D1321). */
import { describe, expect, it } from 'vitest'
import {
  CAMERA_PICTURES_DEFAULTS,
  cameraPicturesFromStore,
} from '../../notification-center/camera-pictures-settings.js'
import { buildCameraPicturesClusterSchema } from '../camera-pictures-schema.js'

describe('camera pictures settings', () => {
  it('are one picture per camera and two live cameras until somebody writes them', () => {
    expect(cameraPicturesFromStore({})).toEqual({ linkedCamerasDefault: 'each', liveCamerasMax: 2 })
    expect(CAMERA_PICTURES_DEFAULTS).toEqual(cameraPicturesFromStore({}))
  })

  it('read what the form stores: a select stores the text of its option', () => {
    expect(
      cameraPicturesFromStore({ linkedCamerasDefault: 'mosaic', liveCamerasMax: '1' }),
    ).toEqual({ linkedCamerasDefault: 'mosaic', liveCamerasMax: 1 })
  })

  it('fall back field by field on a value that means nothing', () => {
    expect(cameraPicturesFromStore({ linkedCamerasDefault: 'grid', liveCamerasMax: 1 })).toEqual({
      linkedCamerasDefault: 'each',
      liveCamerasMax: 1,
    })
    expect(
      cameraPicturesFromStore({ linkedCamerasDefault: 'mosaic', liveCamerasMax: 7 }),
    ).toEqual({ linkedCamerasDefault: 'mosaic', liveCamerasMax: 2 })
  })

  it('every option the form offers is a value the centre reads', () => {
    const fields = buildCameraPicturesClusterSchema().sections.flatMap((s) => s.fields)
    for (const field of fields) {
      if (field.type !== 'select') throw new Error('only selects are offered')
      for (const option of field.options ?? []) {
        const read = cameraPicturesFromStore({ [field.key]: option.value })
        expect(Object.values(read).map(String)).toContain(option.value)
      }
    }
  })
})
