/**
 * A stored command step as the sentence the operator reads on the row: the
 * action's vocabulary phrase with `{device}` and every open arg filled in —
 * "Open Kitchen blind to 40 %".
 */

import type { ActionTarget, Locale, LooseVocabOpenArg, ResolvedVocabAction } from '@dominevo/types'
import {
  findVocabAction,
  REPEAT_ITEM_VAR,
  vocabTextFor,
  vocabularyActionsForDevice,
} from '@dominevo/types'
import {
  type CommandStep,
  matchCommand,
  type StepArgValue,
  splitPhrase,
  TRIGGER_DEVICE_VAR,
} from './command-vocab'

/** How a target is named in a sentence. */
export interface TargetWords {
  readonly deviceName: (id: number) => string
  readonly triggerDevice: string
  readonly roundDevice: string
  /** A domain target (every device of a type or a room). */
  readonly someDevices: string
}

/**
 * The action `actionId` with its wording resolved, as a device of `deviceType`
 * would offer it; `undefined` for an id the vocabulary does not know.
 */
export function resolvedActionById(
  actionId: string,
  deviceType: string | undefined,
): ResolvedVocabAction | undefined {
  const found = findVocabAction(actionId)
  if (found === undefined) return undefined
  return vocabularyActionsForDevice([found.cap], deviceType).find((a) => a.id === actionId)
}

export function targetName(target: ActionTarget, words: TargetWords): string {
  if (target.kind === 'devices') return target.ids.map(words.deviceName).join(', ')
  if (target.kind === 'var') {
    if (target.name === TRIGGER_DEVICE_VAR) return words.triggerDevice
    if (target.name === REPEAT_ITEM_VAR) return words.roundDevice
    return `{${target.name}}`
  }
  return words.someDevices
}

/** One piece of a sentence: template words, a device name, or a filled-in value. */
export interface SentenceToken {
  readonly kind: 'text' | 'device' | 'value'
  readonly text: string
}

const NBSP = ' '

/** A number in the operator's locale, with its display unit after a non-breaking space. */
export function numberWithUnit(value: number, unit: string | undefined, locale: Locale): string {
  const formatted = new Intl.NumberFormat(locale).format(value)
  return unit === undefined || unit === '' ? formatted : `${formatted}${NBSP}${unit}`
}

/** The plain text of a token list. */
export function sentenceText(tokens: readonly SentenceToken[]): string {
  return tokens.map((token) => token.text).join('')
}

function argText(arg: LooseVocabOpenArg, value: StepArgValue, locale: Locale): string {
  if (value.kind === 'var') return `{${value.name}}`
  const offer = arg.offer
  if (offer.kind === 'enum') {
    const choice = offer.values.find((v) => v.value === value.value)
    return choice === undefined ? String(value.value) : vocabTextFor(locale).text(choice.label)
  }
  if (offer.kind === 'number' && typeof value.value === 'number') {
    // The stored number is in the offer's own unit (a picked display unit never rescales it).
    return numberWithUnit(value.value, offer.unit, locale)
  }
  return String(value.value)
}

/** The sentence for a step as tokens, or null while it names no known action. */
export function describeCommandTokens(
  step: CommandStep,
  locale: Locale,
  words: TargetWords,
  deviceType: string | undefined,
): readonly SentenceToken[] | null {
  if (step.actionId === '') return null
  const action = resolvedActionById(step.actionId, deviceType)
  if (action === undefined) return null
  const match = matchCommand([action], step)
  const name = targetName(step.target, words)
  return splitPhrase(vocabTextFor(locale).text(action.phrase)).map((token): SentenceToken => {
    if (token.kind === 'text') return { kind: 'text', text: token.text }
    if (token.key === 'device') return { kind: 'device', text: name }
    const arg = action.openArgs.find((a) => a.key === token.key)
    const value = match?.values[token.key]
    return arg === undefined || value === undefined
      ? { kind: 'text', text: `{${token.key}}` }
      : { kind: 'value', text: argText(arg, value, locale) }
  })
}

/** The sentence for a step as plain text (aria-label, search), or null. */
export function describeCommandStep(
  step: CommandStep,
  locale: Locale,
  words: TargetWords,
  deviceType: string | undefined,
): string | null {
  const tokens = describeCommandTokens(step, locale, words, deviceType)
  return tokens === null ? null : sentenceText(tokens)
}
