/** System → AI → Profiles when the hub does not answer a save. Same invented data as `ai.ts`. */
import { defineFixtures } from './_define'
import aiArea from './ai'

export default defineFixtures({
  area: 'ai-models-not-saved',
  description: 'System → AI → Profiles when the hub does not answer a save',
  handlers: {
    ...aiArea.handlers,
    'mut:aiAssist.setPolicy': { __error: 'the hub did not answer' },
  },
})
