/**
 * System → AI → Profiles with an online service chosen for people's apps and allowed.
 * Same invented data as `ai.ts`.
 */
import { defineFixtures } from './_define'
import aiArea, { appsPolicyView } from './ai'

export default defineFixtures({
  area: 'ai-apps-online-on',
  description: 'System → AI → Profiles with an online model chosen for apps and allowed',
  handlers: {
    ...aiArea.handlers,
    'aiAssist.getPolicy': appsPolicyView('p-cloud-text', true, {
      reach: 'hub-cloud',
      destination: {
        providerType: 'openai-compatible',
        address: 'https://llm.example.com/v1',
        fingerprint: 'fixture-fingerprint',
      },
      servedToPeople: true,
      blockedBy: null,
    }),
  },
})
