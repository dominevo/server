import type { LlmListModelsResult } from '@dominevo/types'
import type { TestVerdict } from '../../components/integrations/connection-test-verdict'

type Translate = (key: string, fallback: string, vars?: Record<string, unknown>) => string

/**
 * A model listing as a connection verdict. A refused listing is `rejected`: the endpoint answered
 * and said no (a wrong key, a wrong address); nothing here is "inconclusive".
 */
export function verdictOfListing(result: LlmListModelsResult, t: Translate): TestVerdict {
  if (!result.ok) return { status: 'rejected', error: result.message }
  const count = result.models.length
  return {
    status: 'validated',
    detail:
      result.source === 'catalog'
        ? t(
            'ai.testOkCatalog',
            'No live model list: the built-in one is used ({{count}} models).',
            { count },
          )
        : t('ai.testOkLive', 'Connected: {{count}} models available.', {
            count,
          }),
  }
}
