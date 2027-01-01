/** The cluster form of `notification-rules`: how a device linked to several cameras is shown (D1321). */
import type { ConfigUISchema } from '@dominevo/types'
import {
  CAMERA_PICTURES_DEFAULTS,
  LINKED_CAMERAS_DEFAULT_KEY,
  LIVE_CAMERAS_MAX_KEY,
} from '../notification-center/camera-pictures-settings.js'
import { NOTIFICATIONS_APP_ID } from '../app-source.js'

const KEYS = 'post-analysis:generalSections.s_camera-pictures'

export function buildCameraPicturesClusterSchema(): ConfigUISchema {
  return {
    sections: [
      {
        id: 'camera-pictures',
        title: 'Devices linked to several cameras',
        titleKey: `${KEYS}.title`,
        // Also drawn in the Notifications app, for an administrator (D1350).
        app: NOTIFICATIONS_APP_ID,
        description:
          'What a notification shows when its device is linked to several cameras, or several cameras saw the alarm.',
        descriptionKey: `${KEYS}.description`,
        columns: 2,
        fields: [
          {
            type: 'select',
            key: LINKED_CAMERAS_DEFAULT_KEY,
            label: 'Several cameras on the same device',
            labelKey: `${KEYS}.linkedCamerasDefault.label`,
            description:
              'For the rules that do not choose, and for the alarm notification. Summaries stay a mosaic.',
            descriptionKey: `${KEYS}.linkedCamerasDefault.description`,
            default: CAMERA_PICTURES_DEFAULTS.linkedCamerasDefault,
            options: [
              {
                value: 'each',
                label: 'One picture per camera',
                labelKey: `${KEYS}.linkedCamerasDefault.o_each.label`,
              },
              {
                value: 'mosaic',
                label: 'Mosaic',
                labelKey: `${KEYS}.linkedCamerasDefault.o_mosaic.label`,
              },
            ],
          },
          {
            type: 'select',
            key: LIVE_CAMERAS_MAX_KEY,
            label: 'Live views in a notification',
            labelKey: `${KEYS}.liveCamerasMax.label`,
            description:
              'The primary one opens. One tap switches to the other: only one is on at a time.',
            descriptionKey: `${KEYS}.liveCamerasMax.description`,
            default: String(CAMERA_PICTURES_DEFAULTS.liveCamerasMax),
            options: [
              { value: '1', label: 'One camera', labelKey: `${KEYS}.liveCamerasMax.o_1.label` },
              {
                value: '2',
                label: 'Up to 2 cameras',
                labelKey: `${KEYS}.liveCamerasMax.o_2.label`,
              },
            ],
          },
        ],
      },
    ],
  }
}
