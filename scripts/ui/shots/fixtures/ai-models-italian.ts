/** `ai-models-forwarded` as an administrator who reads Italian sees it. */
import { defineFixtures } from './_define'
import { FORWARDED_HANDLERS } from './ai-models-forwarded'

export default defineFixtures({
  area: 'ai-models-italian',
  description: 'System → AI → Profiles in Italian',
  handlers: {
    ...FORWARDED_HANDLERS,
    'auth.me': { id: 'u-admin', username: 'admin', isAdmin: true, language: 'it' },
  },
})
