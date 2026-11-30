/**
 * How a capability DECLARES its vocabulary in its own `*.cap.ts` (D1050). The
 * cap vocabulary (D920) is generated from these declarations by
 * `npm run codegen` into `generated/cap-vocabulary.ts`; nothing hand-writes an
 * entry of the map any more (`scripts/check-no-handwritten-cap-vocabulary.ts`).
 *
 * Three places, each next to what it phrases:
 *
 * - an ACTION is declared on the method it calls — `method(input, output,
 *   { kind: 'mutation', actions: [...] })`, typed against that method's Zod
 *   input (fixed `args` and `openArgs` keys) — and a mutation that must never
 *   become a step says why with `notOperatorFacing` there. A method with
 *   neither is refused by `check-cap-vocabulary`: no mutation is offered by
 *   default.
 * - an EVENT's trigger wording (or its excuse) sits on the event declaration.
 * - the rest — the cap's noun, its state triggers, wording overrides by device
 *   type or role, bus events with no declared cap event, and the picker order —
 *   is the cap's `vocabulary` block. A system-scoped cap's block is only the
 *   reason it is never a device's vocabulary.
 *
 * These shapes are string-keyed: a status field, a dynamic-offer method or an
 * effect field cannot be named by its cap's TYPE inside the very object that
 * defines the cap. The generated map is typed `CapVocabularyMap`, which checks
 * every one of those names against the cap definition, and
 * `check-cap-vocabulary` checks values against the Zod schemas.
 */
import type {
  LooseVocabActionGate,
  LooseCapVocabularyEntry,
  LooseVocabEffect,
  LooseVocabOffer,
  LooseVocabActionHold,
  LooseVocabSideEffect,
  LooseVocabOverrides,
  LooseVocabStateTrigger,
  VocabEffectCondition,
  VocabEffectValue,
  VocabEventTrigger,
  VocabIcon,
} from './types.js'
import type { Phrase } from '../../i18n/phrase.js'

/**
 * What a capability WRITES for a vocabulary shape (D1112): the same structure
 * with every {@link Phrase} replaced by its English string. The key and the
 * other languages are the generator's and the `caps` catalog's.
 */
export type Declared<T> = T extends Phrase
  ? string
  : T extends readonly (infer E)[]
    ? readonly Declared<E>[]
    : T extends (...args: never[]) => unknown
      ? T
      : T extends object
        ? { readonly [K in keyof T]: Declared<T[K]> }
        : T

/** A cap's vocabulary entry as its declarations project it: English only. */
export type DeclaredCapVocabularyEntry = Declared<LooseCapVocabularyEntry>

/** A declared event trigger. */
export type DeclaredVocabEventTrigger = Declared<VocabEventTrigger>

/** The operator-supplied keys of a method input (`deviceId` is the target). */
export type MethodActionArgs<TInput> = TInput extends object
  ? Omit<TInput, 'deviceId'>
  : Record<never, never>

/** An open arg of a method action, keyed by the method's own input. */
export interface MethodActionOpenArg<TKey extends string = string> {
  readonly key: TKey
  readonly label: string
  readonly offer: Declared<LooseVocabOffer>
  /** The method accepts the call without it. */
  readonly optional?: boolean
}

/** The state a method action leads to (D983) — see `VocabEffectFor`. */
export type MethodActionEffect<TKey extends string = string> =
  | { readonly field: string; readonly value: VocabEffectValue }
  | { readonly field: string; readonly fromArg: TKey; readonly scale?: number }

/**
 * When a device is offered an action: a read method of the same cap, and the
 * boolean field of its answer that must not be `false`. Only an ANSWERED
 * `false` withdraws the action (D315) — a provider without the method, a read
 * that failed or is still pending keeps it offered. `switch.on` reads
 * `getOptions().supportsSetState`: a switch that only reports offers no on/off.
 */
export type MethodActionGate = LooseVocabActionGate

/**
 * One operator-facing action declared on the method it calls. `TInput` is the
 * method's Zod input; the action's `method` is the key the method is declared
 * under, filled in by codegen.
 */
export interface MethodActionDecl<TInput = Readonly<Record<string, unknown>>> {
  /** Stable id — persisted by steps as their `actionId` (`switch.on`). */
  readonly id: string
  /** Short label for a picker ("Turn on"). */
  readonly label: string
  /** The sentence ("Turn on {device}"); placeholders are `{device}` and arg keys. */
  readonly phrase: string
  readonly icon: VocabIcon
  /** Args baked into the action — never asked. */
  readonly args?: Partial<MethodActionArgs<TInput>>
  /** Args the operator fills. */
  readonly openArgs?: readonly MethodActionOpenArg<keyof MethodActionArgs<TInput> & string>[]
  /** The state this action leads to, when it is one. */
  readonly effect?: MethodActionEffect<keyof MethodActionArgs<TInput> & string>
  /** Further states the command leads to, each under an optional condition on the current slice (D1061). */
  readonly sideEffects?: readonly ((
    | MethodActionEffect<keyof MethodActionArgs<TInput> & string>
    | { readonly field: string; readonly negate: true }
  ) & {
    readonly when?: VocabEffectCondition
  })[]
  /** How the hub holds the command before the device answers (D1061, {@link LooseVocabActionHold}). */
  readonly hold?: {
    readonly effects?: readonly ((
      | MethodActionEffect<keyof MethodActionArgs<TInput> & string>
      | { readonly field: string; readonly negate: true }
    ) & {
      readonly when?: VocabEffectCondition
    })[]
    readonly holdMs?: number
  }
  /** When the device is offered it at all — absent = always ({@link MethodActionGate}). */
  readonly offeredWhen?: MethodActionGate
}

/** A method action as codegen reads it off a method schema, string-keyed. */
export interface LooseMethodActionDecl {
  readonly id: string
  readonly label: string
  readonly phrase: string
  readonly icon: VocabIcon
  readonly args?: Readonly<Record<string, unknown>>
  readonly openArgs?: readonly MethodActionOpenArg[]
  readonly effect?: LooseVocabEffect
  readonly sideEffects?: readonly LooseVocabSideEffect[]
  readonly hold?: LooseVocabActionHold
  readonly offeredWhen?: MethodActionGate
}

/** What a declared cap event is to an automation: a trigger, or an excuse. */
export type EventVocabularyDecl =
  | { readonly trigger: DeclaredVocabEventTrigger; readonly notOperatorFacing?: undefined }
  | { readonly notOperatorFacing: string; readonly trigger?: undefined }

/** The `vocabulary` block of a device-scoped cap. */
export interface DeviceCapVocabularyDecl {
  /** What the cap is, for grouping ("Switch" / "Interruttore"). */
  readonly noun: string
  /**
   * Where the cap's actions and triggers sit among a device's caps in a
   * picker — lower first. Caps of one family share a thousand
   * (actuators 1xxx, appliances 2xxx, camera 3xxx, heat pump 4xxx, sensors 5xxx).
   */
  readonly order: number
  readonly state?: readonly Declared<LooseVocabStateTrigger>[]
  /** Bus events the cap's devices emit with no declared cap event behind them. */
  readonly extraEvents?: readonly DeclaredVocabEventTrigger[]
  /** Wording that differs for a device type or role (a switch that is a siren). */
  readonly overrides?: Declared<LooseVocabOverrides>
  readonly notOperatorFacing?: undefined
}

/** The `vocabulary` block of a system-scoped cap: why it is no device's vocabulary. */
export interface SystemCapVocabularyDecl {
  readonly notOperatorFacing: string
  readonly noun?: undefined
}

/** A cap's `vocabulary` block. */
export type CapVocabularyDecl = DeviceCapVocabularyDecl | SystemCapVocabularyDecl
