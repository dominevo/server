/** System → AI → Profiles while the defaults are still being read. Same invented data as `ai.ts`. */
import { defineFixtures } from './_define'
import aiArea from './ai'

export default defineFixtures({
  area: 'ai-defaults-pending',
  description: 'System → AI → Profiles while the defaults are still being read',
  handlers: { ...aiArea.handlers, 'llm.getDefaults': { __hang: true } },
})
