/** System → AI → Test while a test runs. Same invented data as `ai.ts`. */
import { defineFixtures } from './_define'
import aiArea from './ai'

export default defineFixtures({
  area: 'ai-models-testing',
  description: 'System → AI → Test while a test runs',
  handlers: {
    ...aiArea.handlers,
    'mut:llm.runAbilityTest': { __hang: true },
  },
})
