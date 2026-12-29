/** `ai` as an administrator who reads Italian sees it: the personal accounts of the people. */
import { defineFixtures } from './_define'
import ai from './ai'

export default defineFixtures({
  area: 'ai-own-accounts-italian',
  description: 'System → AI → Providers in Italian, with the personal accounts',
  handlers: {
    ...ai.handlers,
    'auth.me': { id: 'u-admin', username: 'admin', isAdmin: true, language: 'it' },
  },
})
