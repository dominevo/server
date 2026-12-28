/** System → AI with a home server that is off: neither a reading nor a test gets an answer. Same invented data as `ai.ts`. */
import { defineFixtures } from './_define'
import aiArea from './ai'

export default defineFixtures({
  area: 'ai-models-server-off',
  description: 'System → AI with a home server that is off: neither a reading nor a test gets an answer',
  handlers: {
    ...aiArea.handlers,
    'mut:llm.listModels': { ok: false, code: 'network', message: 'connect ETIMEDOUT' },
    'mut:llm.runAbilityTest': { status: 'refused', reason: 'unreachable' },
  },
})
