import { randomUUID } from 'node:crypto'
import {
  BaseAddon,
  type ConfigUISchema,
  type IntegrationTestConnectionResult,
  integrationInstancesCapability,
  isSecretFieldView,
  type ProviderRegistration,
  RecordIntegrationInstances,
  REDACTED_SECRET,
  type WeatherFailureReason,
  weatherFailureOfHttp,
  weatherForecastSourceCapability,
} from '@dominevo/types'
import {
  createPirateWeatherSource,
  requestForecast,
  type WeatherAccount,
} from './forecast-source.js'
import { ACCOUNTS_KIND, type WeatherAccountBody, weatherAccountsKind } from './record-kinds.js'

/** Where a key is tried out: the Greenwich observatory, a landmark and never the hub's own place. */
const TEST_POSITION = { latitude: 51.48, longitude: 0, timeZone: 'Europe/London' } as const

const TEST_ERRORS: Partial<Record<WeatherFailureReason, string>> = {
  'key-refused': 'Pirate Weather refused the key. A new key can take a while to become active.',
  'rate-limited': 'The key has used up its requests for now.',
  timeout: 'Pirate Weather did not answer in time.',
  unreachable: 'Pirate Weather could not be reached.',
}

type AccountRow = {
  readonly id: string
  readonly body: WeatherAccountBody
  readonly enabled: boolean
  readonly secrets: 'resolved' | 'unavailable'
}

function accountOf(row: AccountRow): WeatherAccount {
  return {
    id: row.id,
    name: row.body.name,
    // An unresolved key is a marker, not a key: it must never reach a request.
    apiKey: row.secrets === 'resolved' ? (row.body.apiKey ?? '').trim() : '',
    enabled: row.enabled,
    secrets: row.secrets,
  }
}

/** Pirate Weather (planning#1660, D1285): each account is a source of the hub's forecast. */
export class PirateWeatherAddon extends BaseAddon {
  constructor() {
    super({})
  }

  protected async onInitialize(): Promise<ProviderRegistration[]> {
    const { records, logger } = this.ctx
    if (records === undefined) {
      throw new Error('pirate-weather needs ctx.records — check execution.placement (hub-only)')
    }
    await records.declare({ [ACCOUNTS_KIND]: weatherAccountsKind })
    const now = (): number => Date.now()
    const instances: RecordIntegrationInstances<WeatherAccountBody> =
      new RecordIntegrationInstances<WeatherAccountBody>(records, weatherAccountsKind, {
        description: {
          role: 'services',
          instanceMode: 'multiple',
          kind: ACCOUNTS_KIND,
          canTest: true,
          kinds: [
            {
              id: ACCOUNTS_KIND,
              label: 'Pirate Weather account',
              functionCap: 'weather-forecast-source',
              role: 'services',
            },
          ],
        },
        formSchema: () => this.accountForm(),
        initialBody: (name) => ({ name }),
        mintId: () => `pw-${randomUUID().slice(0, 8)}`,
        configured: (body) => (body.apiKey ?? '').length > 0,
        // Nothing is held between calls: the next one reads the changed record.
        onChanged: async () => undefined,
        test: async ({ id, values }) => {
          const stored = id === null ? null : await instances.readResolved(id)
          return this.testKey(values['apiKey'], stored === null ? '' : accountOf(stored).apiKey)
        },
      })
    logger.info('Pirate Weather initialized')
    return [
      {
        capability: weatherForecastSourceCapability,
        provider: createPirateWeatherSource({
          accounts: async () => (await instances.listResolved()).map(accountOf),
          account: async (id) => {
            const row = await instances.readResolved(id)
            return row === null ? null : accountOf(row)
          },
          fetchFn: fetch,
          logger,
          now,
        }),
      },
      { capability: integrationInstancesCapability, provider: instances.toProvider() },
    ]
  }

  /** One request with the typed key, or with the stored one when the field was left alone. */
  private async testKey(
    typed: unknown,
    storedKey: string,
  ): Promise<IntegrationTestConnectionResult> {
    const fresh =
      typeof typed === 'string' &&
      typed.trim() !== '' &&
      typed !== REDACTED_SECRET &&
      !isSecretFieldView(typed)
    const apiKey = fresh ? typed.trim() : storedKey
    if (apiKey === '') {
      return { success: false, status: 'inconclusive', error: 'Enter the key first.' }
    }
    const startedMs = Date.now()
    const answer = await requestForecast(
      { fetchFn: fetch, now: () => Date.now() },
      apiKey,
      TEST_POSITION,
    )
    if (answer.ok) {
      return { success: true, status: 'validated', latencyMs: Date.now() - startedMs }
    }
    const { reason } = weatherFailureOfHttp(answer)
    return {
      success: false,
      status: reason === 'key-refused' ? 'rejected' : 'inconclusive',
      error: TEST_ERRORS[reason] ?? 'Pirate Weather gave an answer the hub does not understand.',
    }
  }

  private accountForm(): ConfigUISchema {
    return this.schema({
      sections: [
        {
          id: 'account',
          title: 'Account',
          titleKey: 'pirate-weather:account.s_account.title',
          description:
            'Create a free key at pirate-weather.apiable.io. Then choose this account as the source of the forecast.',
          descriptionKey: 'pirate-weather:account.s_account.description',
          fields: [
            {
              type: 'password',
              key: 'apiKey',
              label: 'API key',
              labelKey: 'pirate-weather:account.s_account.apiKey.label',
              description: 'Kept in the keychain of the hub and sent only to Pirate Weather.',
              descriptionKey: 'pirate-weather:account.s_account.apiKey.description',
              showToggle: true,
              required: true,
            },
          ],
        },
      ],
    })
  }
}

export default PirateWeatherAddon
