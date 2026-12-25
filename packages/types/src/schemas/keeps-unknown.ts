import type { z } from 'zod'

/**
 * A loose schema typed as the plain one: parsing keeps unknown keys, while the type names only the
 * known ones, so a misspelled property does not compile.
 */
export type KeepsUnknown<Shape extends z.ZodType> = z.ZodType<z.output<Shape>, z.input<Shape>>
