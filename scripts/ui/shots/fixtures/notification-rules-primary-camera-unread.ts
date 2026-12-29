/** `notification-rules-primary-camera` while the links of the cameras cannot be read. */
import { defineFixtures } from './_define'
import { PRIMARY_CAMERA_HANDLERS } from './notification-rules-primary-camera'

export default defineFixtures({
  area: 'notification-rules-primary-camera-unread',
  description: 'The primary camera while the camera links are unreadable',
  handlers: {
    ...PRIMARY_CAMERA_HANDLERS,
    'deviceManager.getLinkedDevicesBatch': { __error: 'The hub did not answer' },
  },
})
