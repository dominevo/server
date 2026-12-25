import { z } from 'zod'

/**
 * Leaf schemas repeated across the modules every addon runner loads, built once.
 *
 * Each `z.string().min(1)` or `z.number().int()…` written in place costs
 * 16-20 KB of heap in EVERY runner process. A zod schema is immutable, so one
 * instance serves every field: `.optional()`, `.meta()` and `.describe()` return
 * a new schema and leave the shared one alone.
 *
 * Module-private to `@dominevo/types`: not exported from the package.
 */
export const NonEmptyString = z.string().min(1)
export const PositiveInt = z.number().int().positive()
export const NonNegativeInt = z.number().int().nonnegative()
