/**
 * The pieces every cap contribution is written with (D1023): the contribution
 * shape, the boundary parse, and the builders of an action, a reading and a
 * fact. Shared by `hero-contributions.ts` and the per-theme contribution files,
 * so a contribution reads the same wherever it lives.
 */
import type { z } from 'zod'
import type { VocabIcon } from './cap-vocabulary-icon.js'
import type { HeroContext, HeroFragment, StateReading } from './hero-fragment.js'
import type { HeroMeasurement } from './hero-measurement.js'
import type {
  HeroAction,
  HeroArgs,
  HeroConfirm,
  HeroControl,
  HeroFact,
  HeroRow,
} from './hero-model.js'
import type { HeroState } from './hero-state.js'
import { type Draft, type HeroPhrase, heroPhrase } from './hero-draft.js'
import { isKnownChangeTime } from '../level-change-stamp.js'

export interface HeroContribution {
  readonly cap: string
  readonly contribute: (slice: unknown, ctx: HeroContext) => HeroFragment
}

/** Parses the raw slice with the cap's own schema; `undefined` when it does not parse. */
export function contribution<S>(
  cap: string,
  schema: z.ZodType<S>,
  build: (slice: S | undefined, ctx: HeroContext) => HeroFragment,
): HeroContribution {
  return {
    cap,
    contribute: (raw, ctx) => {
      const parsed = schema.safeParse(raw)
      return build(parsed.success ? parsed.data : undefined, ctx)
    },
  }
}

/** The fragment, carrying the cap's single measurement when it has one. */
export function measured(
  fragment: HeroFragment,
  measurement: Draft<HeroMeasurement> | undefined,
): HeroFragment {
  return measurement === undefined ? fragment : { ...fragment, measurement }
}

export function action(
  id: string,
  label: HeroPhrase,
  icon: VocabIcon,
  cap: string,
  method: string,
  args: HeroArgs = {},
  emphasis: 'primary' | 'normal' = 'normal',
  confirm: HeroConfirm | null = null,
): Draft<HeroAction> {
  return { id, label, icon, call: { cap, method, args }, emphasis, confirm }
}

export const asAction = (a: Draft<HeroAction>): Draft<HeroControl> => ({
  kind: 'action',
  action: a,
})

export function reading(
  source: StateReading['source'],
  state: HeroState,
  assumed = false,
  title?: HeroPhrase,
): StateReading {
  return title === undefined ? { source, state, assumed } : { source, state, assumed, title }
}

export function fact(
  id: Draft<HeroFact>['id'],
  icon: Draft<HeroFact>['icon'],
  text: HeroPhrase,
  tone: Draft<HeroFact>['tone'] = 'muted',
): Draft<HeroFact> {
  return { id, icon, text, tone }
}

export function row(
  id: Draft<HeroRow>['id'],
  icon: Draft<HeroRow>['icon'],
  status: HeroPhrase | null,
  controls: readonly Draft<HeroControl>[] = [],
): Draft<HeroRow> {
  return { id, icon, status, controls: [...controls] }
}

/** "5 min" / "3 h" / "2 d" since `at`; `null` when the moment is unknown (0, 1) or in the future. */
export function elapsedText(at: number, now: number): HeroPhrase | null {
  if (!isKnownChangeTime(at) || at > now) return null
  const min = Math.floor((now - at) / 60_000)
  if (min < 1) return heroPhrase('kit.elapsedText.justNow', 'just now')
  if (min < 60) return heroPhrase('kit.elapsedText.minutes', '{min} min ago', { min: String(min) })
  const h = Math.floor(min / 60)
  if (h < 48) return heroPhrase('kit.elapsedText.hours', '{h} h ago', { h: String(h) })
  const d = Math.floor(h / 24)
  return heroPhrase('kit.elapsedText.days', '{d} d ago', { d: String(d) })
}

/** Joins words with " · ", skipping what is not there. */
export function joinText(parts: readonly (HeroPhrase | null)[]): HeroPhrase | null {
  const present = parts.filter((p): p is HeroPhrase => p !== null)
  if (present.length === 0) return null
  return present.reduce((first, second) =>
    heroPhrase('kit.joinText', '{first} · {second}', { first, second }),
  )
}
