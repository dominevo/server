/**
 * System → AI → Profiles with a model on the operator's own machines chosen for people's apps.
 * Same invented data as `ai.ts`.
 */
import { defineFixtures } from './_define'
import aiArea, { appsPolicyView } from './ai'

export default defineFixtures({
  area: 'ai-apps-local',
  description: 'System → AI → Profiles with a local model chosen for apps',
  handlers: {
    ...aiArea.handlers,
    'aiAssist.getPolicy': appsPolicyView('p-local-vision', false, {
      reach: 'hub-local',
      servedToPeople: true,
      blockedBy: null,
    }),
  },
})
