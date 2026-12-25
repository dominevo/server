import { z } from 'zod'

/**
 * The TVs on the network that are not devices yet (planning#1541): what `deviceManager.getTvSearch`
 * answers and what `addFoundTv` can refuse with. A TV here is anything the hub can play a film on.
 */

/**
 * Whether anything on this hub looks for TVs. `off`: the add-ons that do are switched off.
 * `unknown`: not asked yet, or an add-on that may do it does not answer; never "there is none".
 */
export const TvProviderAvailabilitySchema = z.enum(['available', 'off', 'none', 'unknown'])
export type TvProviderAvailability = z.infer<typeof TvProviderAvailabilitySchema>

/** `idle`: nobody searched, or so long ago that the answer no longer says what is there. */
export const TvSearchStateSchema = z.enum(['idle', 'searching', 'finished', 'failed'])
export type TvSearchState = z.infer<typeof TvSearchStateSchema>

export const FoundTvSchema = z.object({
  /** The same in every search. `addFoundTv` takes it. */
  id: z.string(),
  name: z.string(),
  model: z.string().nullable(),
  addonId: z.string(),
  addonName: z.string(),
  /** `null` = it did not say. One that said it shows no video is not listed. */
  playsVideo: z.literal(true).nullable(),
})
export type FoundTv = z.infer<typeof FoundTvSchema>

export const TvSearchSchema = z.object({
  state: TvSearchStateSchema,
  /** Of the last search started. Null when `idle`. */
  startedAt: z.number().nullable(),
  /** Null while it runs, and when `idle`. */
  finishedAt: z.number().nullable(),
  providers: TvProviderAvailabilitySchema,
  /**
   * The TVs that answered the last search that finished, and are not devices yet. `null` = no search
   * has an answer to give, which is not "none found". While another search runs, the ones it already
   * found are in it too.
   */
  found: z.array(FoundTvSchema).readonly().nullable(),
  /** Add-ons that could not search, by name: with any here, an empty `found` is not the whole answer. */
  notSearched: z.array(z.string()).readonly(),
  /** Add-ons not asked because they are switched off, by name. Empty when all are: see `providers`. */
  switchedOff: z.array(z.string()).readonly(),
})
export type TvSearch = z.infer<typeof TvSearchSchema>

/**
 * `not-found`: no such TV. `integration-off`: the integration it would go to is switched off.
 * `integration-unavailable`: the integrations could not be read, or one has to be made by hand first.
 * `addon-unavailable`: the add-on that found it does not answer. `failed`: the add-on could not add it.
 */
export const AddFoundTvRefusalSchema = z.enum([
  'not-found',
  'integration-off',
  'integration-unavailable',
  'addon-unavailable',
  'failed',
])
export type AddFoundTvRefusal = z.infer<typeof AddFoundTvRefusalSchema>

export const AddFoundTvResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    deviceId: z.number().int(),
    /** It was a device before this call, through this add-on or another. */
    alreadyAdded: z.boolean(),
  }),
  z.object({ ok: z.literal(false), reason: AddFoundTvRefusalSchema }),
])
export type AddFoundTvResult = z.infer<typeof AddFoundTvResultSchema>
