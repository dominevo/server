/** The cluster form of `notification-rules`: how a device linked to several cameras is shown (D1321). */
import type { ConfigUISchema } from '@dominevo/types'
import {
  CAMERA_PICTURES_DEFAULTS,
  LINKED_CAMERAS_DEFAULT_KEY,
  LIVE_CAMERAS_MAX_KEY,
} from '../notification-center/camera-pictures-settings.js'

const KEYS = 'post-analysis:generalSections.s_camera-pictures'

export function buildCameraPicturesClusterSchema(): ConfigUISchema {
  return {
    sections: [
      {
        id: 'camera-pictures',
        title: 'Devices linked to several cameras',
        titleKey: `${KEYS}.title`,
        description:
          'What a notification shows when its device is linked to several cameras, or several cameras saw the alarm.',
        descriptionKey: `${KEYS}.description`,
        columns: 2,
        fields: [
          {
            type: 'select',
            key: LINKED_CAMERAS_DEFAULT_KEY,
            label: 'Pictures',
            labelKey: `${KEYS}.linkedCamerasDefault.label`,
            description:
              'For rules that do not choose. A notifier that takes one picture always gets the mosaic.',
            descriptionKey: `${KEYS}.linkedCamerasDefault.description`,
            default: CAMERA_PICTURES_DEFAULTS.linkedCamerasDefault,
            options: [
              {
                value: 'each',
                label: 'One per camera',
                labelKey: `${KEYS}.linkedCamerasDefault.o_each.label`,
              },
              {
                value: 'mosaic',
                label: 'One mosaic',
                labelKey: `${KEYS}.linkedCamerasDefault.o_mosaic.label`,
              },
            ],
          },
          {
            type: 'select',
            key: LIVE_CAMERAS_MAX_KEY,
            label: 'Live cameras',
            labelKey: `${KEYS}.liveCamerasMax.label`,
            description: 'How many cameras the app can show live from one notification.',
            descriptionKey: `${KEYS}.liveCamerasMax.description`,
            default: String(CAMERA_PICTURES_DEFAULTS.liveCamerasMax),
            options: [
              { value: '1', label: 'One', labelKey: `${KEYS}.liveCamerasMax.o_1.label` },
              { value: '2', label: 'Two', labelKey: `${KEYS}.liveCamerasMax.o_2.label` },
            ],
          },
        ],
      },
    ],
  }
}
