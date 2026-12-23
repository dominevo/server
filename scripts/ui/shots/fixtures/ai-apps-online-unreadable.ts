/**
 * System → AI → Profiles with an online model chosen for people's apps whose address the hub
 * cannot read (a base URL with no scheme): the switch cannot be turned on.
 * Same invented data as `ai.ts`.
 */
import { defineFixtures } from './_define'
import aiArea, { appsPolicyView } from './ai'

export default defineFixtures({
  area: 'ai-apps-online-unreadable',
  description: 'System → AI → Profiles with an online model for apps whose destination cannot be determined',
  handlers: {
    ...aiArea.handlers,
    'aiAssist.getPolicy': appsPolicyView('p-cloud-text', false, {
      reach: 'hub-cloud',
      destination: null,
      servedToPeople: false,
      blockedBy: 'cloud-not-allowed',
    }),
  },
})
