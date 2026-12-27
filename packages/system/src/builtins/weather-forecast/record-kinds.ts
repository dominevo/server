/** What the forecast hub keeps: each person's places, the chosen source, the last forecasts. */
import {
  WeatherCreditSchema,
  type WeatherCredit,
  WeatherForecastDataSchema,
  type WeatherForecastData,
  defineRecordKinds,
  type DefinedRecordKind,
} from '@dominevo/types'
import { z } from 'zod'
import type { IsolatedRecordKinds } from '../records-isolated.js'

/** A forecast nobody refreshed for this long says nothing any more: its last day has passed. */
export const FORECAST_ROW_TTL_MS: number = 16 * 24 * 60 * 60 * 1_000
/** 16 days of hours, with every field filled, stay well under this. */
const FORECAST_ROW_MAX_BYTES = 512 * 1024

export interface StoredWeatherPlace {
  readonly id: string
  readonly name: string
  readonly region: string | null
  readonly country: string | null
  /** Rounded before it is stored: the hub keeps no finer position than it sends. */
  readonly latitude: number
  readonly longitude: number
  readonly timeZone: string
  /** Absent on a place saved before this was kept. */
  readonly addedAtMs?: number
}
export interface WeatherPlacesBody {
  readonly places: readonly StoredWeatherPlace[]
  /** The ids of removed places, newest last: a widget that names one is told so. */
  readonly removed: readonly string[]
}
const PlacesBodySchema: z.ZodType<WeatherPlacesBody> = z.object({
  places: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      region: z.string().nullable(),
      country: z.string().nullable(),
      latitude: z.number(),
      longitude: z.number(),
      timeZone: z.string().min(1),
      addedAtMs: z.number().optional(),
    }),
  ),
  removed: z.array(z.string().min(1)),
})

export interface WeatherChoiceBody {
  /** `<addonId>:<sourceId>`; `null` = the built-in source. */
  readonly sourceId: string | null
}
const ChoiceBodySchema: z.ZodType<WeatherChoiceBody> = z.object({
  sourceId: z.string().min(1).nullable(),
})

export interface WeatherForecastRowBody {
  readonly sourceId: string
  /** A digest of the position, the same whatever the source: what a removed place deletes by. */
  readonly spot: string
  readonly sourceName: string
  readonly credit: WeatherCredit
  readonly fetchedAtMs: number
  /** Until when the source said the answer stays good. */
  readonly expiresAtMs: number | null
  readonly forecast: WeatherForecastData
}
export const ForecastRowBodySchema: z.ZodType<WeatherForecastRowBody> = z.object({
  sourceId: z.string().min(1),
  spot: z.string().min(1),
  sourceName: z.string().min(1),
  credit: WeatherCreditSchema,
  fetchedAtMs: z.number(),
  expiresAtMs: z.number().nullable(),
  forecast: WeatherForecastDataSchema,
})

const _weatherRecordKinds = defineRecordKinds({
  'person-places': {
    schema: PlacesBodySchema,
    class: 'config',
    writeTrigger: 'a person adds, renames or removes one of their places',
    device: 'none',
    at: 'none',
    retention: {
      none: 'one small row per person who saved a place, the only copy of their list; it goes with the user (deleteUser removes it)',
    },
  },
  'house-places': {
    schema: PlacesBodySchema,
    class: 'config',
    writeTrigger: 'an administrator adds, renames or removes a place of the house',
    device: 'none',
    at: 'none',
    retention: { none: 'one row; the only copy of the places of the house' },
  },
  choice: {
    schema: ChoiceBodySchema,
    class: 'config',
    writeTrigger: 'an administrator chooses the source of the forecast',
    device: 'none',
    at: 'none',
    retention: { none: 'one row; without it the built-in source is used' },
  },
  forecasts: {
    schema: ForecastRowBodySchema,
    class: 'ephemeral',
    writeTrigger:
      'a source answered a forecast somebody asked for; the row id is a digest, so no line that names a row names a position',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'spot', fields: ['spot'] }],
    retention: { ttlMs: FORECAST_ROW_TTL_MS, from: 'write' },
    maxDataBytes: FORECAST_ROW_MAX_BYTES,
  },
}) satisfies IsolatedRecordKinds

export type WeatherRecordKindsMap = {
  readonly 'person-places': DefinedRecordKind<z.ZodType<WeatherPlacesBody>>
  readonly 'house-places': DefinedRecordKind<z.ZodType<WeatherPlacesBody>>
  readonly choice: DefinedRecordKind<z.ZodType<WeatherChoiceBody>>
  readonly forecasts: DefinedRecordKind<z.ZodType<WeatherForecastRowBody>>
}
export const weatherRecordKinds: WeatherRecordKindsMap = _weatherRecordKinds
