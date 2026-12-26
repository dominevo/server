/** System → AI → Profiles while the defaults could not be read. Same invented data as `ai.ts`. */
import { defineFixtures } from './_define'
import aiArea from './ai'

export default defineFixtures({
  area: 'ai-defaults-failed',
  description: 'System → AI → Profiles while the defaults could not be read',
  handlers: { ...aiArea.handlers, 'llm.getDefaults': { __error: 'the hub did not answer' } },
})
