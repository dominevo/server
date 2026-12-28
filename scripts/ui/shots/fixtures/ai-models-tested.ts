/** System → AI → Test with outcomes of an earlier run, right and wrong. Same invented data as `ai.ts`. */
import { defineFixtures } from './_define'
import aiArea, { CHAT_ON, INSTANCES } from './ai'
import { NOW } from './_time'

const test = (outcome: 'passed' | 'failed', ms: number) => ({
  outcome,
  at: NOW,
  ms,
  model: 'birch-14-vision',
  ...(outcome === 'failed' ? { reason: 'wrong-answer' } : {}),
})

const TESTED = [
  { ...CHAT_ON, test: test('passed', 1800) },
  { ability: 'pictures', origin: 'declared', on: false, test: test('failed', 3100) },
]

const SWITCHED_OFF = [
  { ...CHAT_ON, test: test('passed', 900) },
  { ability: 'pictures', origin: 'tested', on: false, test: test('passed', 4200) },
]

export default defineFixtures({
  area: 'ai-models-tested',
  description: 'System → AI → Test with outcomes of an earlier run, right and wrong',
  handlers: {
    ...aiArea.handlers,
    'integrationInstances.listInstances': INSTANCES.map((row) => ({
      ...row,
      formValues: {
        ...row.formValues,
        ...(row.id === 'p-lan-server' ? { abilities: TESTED } : {}),
        ...(row.id === 'p-local-vision' ? { abilities: SWITCHED_OFF } : {}),
      },
    })),
  },
})
