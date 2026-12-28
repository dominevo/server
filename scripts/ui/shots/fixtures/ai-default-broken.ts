/**
 * System → AI → Profiles with both defaults broken: the text default names a profile that is
 * switched off, the vision default names one whose provider is gone. Same invented data as `ai.ts`.
 */
import { defineFixtures } from './_define'
import aiArea from './ai'

export default defineFixtures({
  area: 'ai-default-broken',
  description: 'System → AI → Profiles with a disabled text default and an unserved vision default',
  handlers: {
    ...aiArea.handlers,
    'llm.getDefaults': [
      { selector: { purpose: 'text' }, profileId: 'p-mac-on-device', problem: 'disabled' },
      { selector: { purpose: 'vision' }, profileId: 'p-local-vision', problem: 'not-served' },
      { selector: { consumer: 'package-confirm' }, profileId: 'p-retired', problem: 'missing' },
    ],
  },
})
