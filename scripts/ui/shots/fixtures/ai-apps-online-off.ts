/**
 * System → AI → Profiles with an online service chosen for people's apps and the switch still off:
 * apps are not served.
 * Same invented data as `ai.ts`.
 */
import { defineFixtures } from './_define'
import aiArea, { appsPolicyView } from './ai'

export default defineFixtures({
  area: 'ai-apps-online-off',
  description: 'System → AI → Profiles with an online model chosen for apps, not allowed yet',
  handlers: {
    ...aiArea.handlers,
    'aiAssist.getPolicy': appsPolicyView('p-cloud-text', false, {
      reach: 'hub-cloud',
      destination: {
        providerType: 'openai-compatible',
        address: 'https://llm.example.com/v1',
        fingerprint: 'fixture-fingerprint',
      },
      servedToPeople: false,
      blockedBy: 'cloud-not-allowed',
    }),
  },
})
