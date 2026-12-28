/** System → AI → Profiles while what people are served with cannot be read. Same invented data as `ai.ts`. */
import { defineFixtures } from './_define'
import aiArea from './ai'

export default defineFixtures({
  area: 'ai-models-unread',
  description: 'System → AI → Profiles while what people are served with cannot be read',
  handlers: {
    ...aiArea.handlers,
    'aiAssist.getPolicy': { __error: 'policy store offline' },
  },
})
