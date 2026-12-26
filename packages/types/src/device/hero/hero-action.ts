/**
 * A command the hero offers and the call it makes (D1023): split from the model so the parts of the
 * device's page can carry one too.
 */
import { z } from 'zod'
import { type IconKey, IconKeySchema } from '../icon-catalog.js'
import { type HeroText, HeroTextSchema } from './hero-text.js'

/** Argument values an action carries; the device id is added by the renderer. */
export type HeroScalar = string | number | boolean
/** A scalar, or a nested object of them (a cap input such as `{ color: { mode, hsv: { h, s, v } } }`). */
export type HeroArgValue = HeroScalar | { [key: string]: HeroArgValue }
export const HeroArgValueSchema: z.ZodType<HeroArgValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.record(z.string(), HeroArgValueSchema)]),
)
export const HeroArgsSchema = z.record(z.string(), HeroArgValueSchema)
export type HeroArgs = z.infer<typeof HeroArgsSchema>

function setArgAt(args: HeroArgs, keys: readonly string[], value: HeroScalar): HeroArgs {
  const [head, ...rest] = keys
  if (head === undefined) return args
  if (rest.length === 0) return { ...args, [head]: value }
  const child = args[head]
  const base: HeroArgs = typeof child === 'object' ? child : {}
  return { ...args, [head]: setArgAt(base, rest, value) }
}

/**
 * `args` with the chosen value set at `path` (`level`, or `control.value` for a value
 * that lives inside a nested argument). The original is not touched; a renderer builds
 * the call of a slider or picker with this.
 */
export function heroArgsWithValue(args: HeroArgs, path: string, value: HeroScalar): HeroArgs {
  return setArgAt(args, path.split('.'), value)
}

/** A cap method called on the hero's device. */
export const HeroCallSchema = z.object({
  cap: z.string(),
  method: z.string(),
  args: HeroArgsSchema,
})
export type HeroCall = z.infer<typeof HeroCallSchema>

/** The question a surface asks before it runs a control; the words are the surface's own. */
export const HeroConfirmSchema = z.enum(['off-while-running', 'unlock', 'install', 'press'])
export type HeroConfirm = z.infer<typeof HeroConfirmSchema>

/**
 * Declared by its interface, like {@link HeroPill}: an action sits in every control,
 * and a second inferred copy of it pushes the `hero-layout` capability's type past what
 * the compiler can print (TS7056).
 */
export interface HeroAction {
  /** Unique within the model; the `gated` list and the specs name it. */
  readonly id: string
  readonly label: HeroText
  readonly icon: IconKey
  readonly call: HeroCall
  readonly emphasis: 'primary' | 'normal'
  /** Ask before running it. */
  readonly confirm: HeroConfirm | null
}
export const HeroActionSchema: z.ZodType<HeroAction> = z.object({
  id: z.string(),
  label: HeroTextSchema,
  icon: IconKeySchema,
  call: HeroCallSchema,
  emphasis: z.enum(['primary', 'normal']),
  confirm: HeroConfirmSchema.nullable(),
})
