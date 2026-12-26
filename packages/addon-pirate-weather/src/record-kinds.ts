import { type DefinedRecordKind, defineEntryKind } from '@dominevo/types'
import { z } from 'zod'

export type WeatherAccountBody = {
  readonly name: string
  readonly apiKey?: string | undefined
}

export const WeatherAccountBodySchema: z.ZodType<WeatherAccountBody> = z.object({
  name: z.string().min(1),
  apiKey: z.string().optional().meta({ secret: true }),
})

export const ACCOUNTS_KIND = 'accounts'

export const weatherAccountsKind: DefinedRecordKind<z.ZodType<WeatherAccountBody>> =
  defineEntryKind(ACCOUNTS_KIND, {
    title: 'Pirate Weather account',
    nameField: 'name',
    schema: WeatherAccountBodySchema,
    writeTrigger: 'an operator adds or edits a weather account',
  })
