/** `notification-rules-primary-camera` as an administrator who reads Italian sees it. */
import { defineFixtures } from './_define'
import { PRIMARY_CAMERA_HANDLERS } from './notification-rules-primary-camera'

export default defineFixtures({
  area: 'notification-rules-primary-camera-italian',
  description: 'Linked cameras and the primary camera in Italian',
  handlers: {
    ...PRIMARY_CAMERA_HANDLERS,
    'auth.me': { id: 'u-admin', username: 'admin', isAdmin: true, language: 'it' },
  },
})
