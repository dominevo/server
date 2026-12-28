/** System → AI → Profiles and Test with no model. Same invented data as `ai.ts`. */
import { defineFixtures } from './_define'
import aiArea from './ai'

export default defineFixtures({
  area: 'ai-models-none',
  description: 'System → AI → Profiles and Test with no model',
  handlers: {
    ...aiArea.handlers,
    'integrationInstances.listInstances': [],
  },
})
