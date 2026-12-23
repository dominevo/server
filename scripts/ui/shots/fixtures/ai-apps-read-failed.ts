/**
 * System → AI → Profiles while the read of the model for people's apps fails: no picker is drawn.
 * Same invented data as `ai.ts`.
 */
import { defineFixtures } from './_define'
import aiArea, { appsPolicyView } from './ai'

export default defineFixtures({
  area: 'ai-apps-read-failed',
  description: 'System → AI → Profiles with the apps policy read failing',
  handlers: {
    ...aiArea.handlers,
    'aiAssist.getPolicy': { __error: 'policy store offline' },
  },
})
