/** `device-form` as an administrator who reads Italian sees it: the hub's codes, in Italian. */
import { defineFixtures } from './_define'
import deviceForm from './device-form'

export default defineFixtures({
  area: 'device-form-italian',
  description: 'The form of a device, in Italian',
  handlers: {
    ...deviceForm.handlers,
    'auth.me': { id: 'u-admin', username: 'admin', isAdmin: true, language: 'it' },
  },
})
