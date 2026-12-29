/**
 * One plain line per automation step — what it DOES, from the step's data —
 * for the head of its card: "Open Kitchen blind", "Wait 5 min", "If Summer is
 * on · Notify: Door open". The line is read-only text: the editing controls
 * stay in the card body.
 */

import type {
  AutomationAction,
  AutomationWhen,
  DeviceIsLeaf,
  Locale,
  AutomationConditionOperator,
  NumericInput,
  WaitUnit,
} from '@dominevo/types'
import { isQuantityValue } from '@dominevo/types'
import type { TFunction } from 'i18next'
import {
  vocabularyFieldLabel,
  vocabularyValueLabel,
} from '../../../components/device/customize/vocabulary-field-label'
import { turnOffWords } from '../../../components/device-do-action/turn-off'
import { type TargetWords } from '../flow/command-phrase'
import { describeCommandTokens, type SentenceToken, sentenceText } from '../flow/command-phrase'
import type { AutomationDevice } from './automation-data'
import type { LeafKind } from './recipe-parts'

/** What the line needs to name things: the translator, the locale, the fleet's names. */
export interface StepSummaryContext {
  readonly t: TFunction
  readonly locale: Locale
  readonly devices: readonly AutomationDevice[]
  readonly words: TargetWords
  /** The row's name for a condition kind ("Device state"), for a leaf the line cannot spell out. */
  readonly leafKindLabel: (kind: LeafKind) => string
}

const MAX_TEXT = 60

function clip(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > MAX_TEXT ? `${one.slice(0, MAX_TEXT - 1)}…` : one
}

/** 300 → "5 min", 90 → "1 min 30 s", 3600 → "1 h". */
export function durationText(seconds: number, t: TFunction): string {
  const total = Math.max(0, Math.round(seconds))
  if (total === 0) return t('automation.stepSummary.durS', '{{n}} s', { n: 0 })
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const parts = [
    h > 0 ? t('automation.stepSummary.durH', '{{n}} h', { n: h }) : null,
    m > 0 ? t('automation.stepSummary.durMin', '{{n}} min', { n: m }) : null,
    s > 0 ? t('automation.stepSummary.durS', '{{n}} s', { n: s }) : null,
  ]
  return parts.filter((p): p is string => p !== null).join(' ')
}

const OPERATOR_SYMBOL: Readonly<Record<AutomationConditionOperator, string>> = {
  eq: '=',
  ne: '≠',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  contains: '∋',
  in: '∈',
}

function leafValueText(leaf: DeviceIsLeaf, locale: Locale): string {
  const named = (value: string | number | boolean): string =>
    vocabularyValueLabel(leaf.cap, leaf.fieldPath, String(value), locale)
  const value = leaf.value
  if (isQuantityValue(value)) return String(value.value)
  if (typeof value === 'object') return value.map(named).join(', ')
  return named(value)
}

/** The field's name; a path nothing names reads as its last part. */
function leafFieldText(leaf: DeviceIsLeaf, locale: Locale): string {
  const label = vocabularyFieldLabel(leaf.cap, leaf.fieldPath, locale)
  return label === leaf.fieldPath ? (leaf.fieldPath.split('.').pop() ?? leaf.fieldPath) : label
}

function deviceIsText(leaf: DeviceIsLeaf, ctx: StepSummaryContext): string {
  const name = ctx.words.deviceName(leaf.deviceId)
  if (leaf.operator === 'eq' && leaf.value === true) {
    return ctx.t('automation.stepSummary.isOn', '{{device}} is on', {
      device: name,
    })
  }
  if (leaf.operator === 'eq' && leaf.value === false) {
    return ctx.t('automation.stepSummary.isOff', '{{device}} is off', {
      device: name,
    })
  }
  const field = leafFieldText(leaf, ctx.locale)
  return `${name} · ${field} ${OPERATOR_SYMBOL[leaf.operator]} ${leafValueText(leaf, ctx.locale)}`
}

/** A condition in a few words: a device state is spelled out, any other row by its kind. */
export function whenText(when: AutomationWhen, ctx: StepSummaryContext): string {
  if (when.kind === 'all' || when.kind === 'any') {
    const joiner =
      when.kind === 'all'
        ? ctx.t('automation.stepSummary.and', ' and ')
        : ctx.t('automation.stepSummary.or', ' or ')
    return when.children.map((child) => whenText(child, ctx)).join(joiner)
  }
  if (when.kind === 'not') {
    return ctx.t('automation.stepSummary.not', 'not ({{what}})', {
      what: whenText(when.child, ctx),
    })
  }
  if (when.kind === 'device-is') return deviceIsText(when, ctx)
  return ctx.leafKindLabel(when.kind)
}

/** A numeric field in a sentence: the number, or the variable it is bound to as `{name}`. */
export function numericText(value: NumericInput): string {
  return typeof value === 'number' ? String(value) : `{${value.$var}}`
}

function waitText(action: Extract<AutomationAction, { kind: 'wait' }>, t: TFunction): string {
  const unit = action.unit ?? 'seconds'
  if (typeof action.seconds === 'number' && unit === 'seconds') {
    return t('automation.stepSummary.wait', 'Wait {{duration}}', {
      duration: durationText(action.seconds, t),
    })
  }
  const units: Readonly<Record<WaitUnit, string>> = {
    seconds: t('automation.stepSummary.unitSeconds', 's'),
    minutes: t('automation.stepSummary.unitMinutes', 'min'),
    hours: t('automation.stepSummary.unitHours', 'h'),
  }
  return t('automation.stepSummary.waitAmount', 'Wait {{amount}} {{unit}}', {
    amount: numericText(action.seconds),
    unit: units[unit],
  })
}

function guardOf(action: AutomationAction): AutomationWhen | undefined {
  if (
    action.kind === 'command' ||
    action.kind === 'wait' ||
    action.kind === 'stop' ||
    action.kind === 'set'
  ) {
    return action.if
  }
  return undefined
}

function repeatText(
  action: Extract<AutomationAction, { kind: 'repeat' }>,
  ctx: StepSummaryContext,
): string {
  const { t } = ctx
  const loop = action.loop
  if (loop.by === 'count') {
    return typeof loop.count === 'number'
      ? t('automation.stepSummary.repeatCount', 'Repeat {{count}} times', { count: loop.count })
      : t('automation.stepSummary.repeatCountVar', 'Repeat {{times}} times', {
          times: numericText(loop.count),
        })
  }
  if (loop.by === 'forEach') {
    return t('automation.stepSummary.repeatEach', 'Repeat for {{count}} devices', {
      count: loop.target.ids.length,
    })
  }
  const what = whenText(loop.when, ctx)
  return loop.by === 'while'
    ? t('automation.stepSummary.repeatWhile', 'Repeat while {{what}}', { what })
    : t('automation.stepSummary.repeatUntil', 'Repeat until {{what}}', {
        what,
      })
}

function commandTokens(
  action: Extract<AutomationAction, { kind: 'command' }>,
  ctx: StepSummaryContext,
): readonly SentenceToken[] {
  const target = action.target
  const deviceType =
    target.kind === 'devices' ? ctx.devices.find((d) => d.id === target.ids[0])?.type : undefined
  const sentence = describeCommandTokens(action, ctx.locale, ctx.words, deviceType)
  if (sentence === null) {
    return [
      {
        kind: 'text',
        text: ctx.t('automation.stepSummary.pickCommand', 'Choose a device command'),
      },
    ]
  }
  const off = turnOffWords(ctx.t, action.onFor)
  return off === null ? sentence : [...sentence, { kind: 'text', text: ` · ${off}` }]
}

function bodyOf(action: AutomationAction, ctx: StepSummaryContext): string {
  const { t } = ctx
  switch (action.kind) {
    case 'command':
      return sentenceText(commandTokens(action, ctx))
    case 'wait':
      return waitText(action, t)
    case 'wait-until':
      return t('automation.stepSummary.waitUntil', 'Wait until {{what}}', {
        what: whenText(action.when, ctx),
      })
    case 'set':
      return t('automation.stepSummary.set', 'Set {{names}}', {
        names: Object.keys(action.vars).join(', '),
      })
    case 'stop':
      return t('automation.stepSummary.stop', 'Stop: {{reason}}', {
        reason: clip(action.reason),
      })
    case 'notify':
      return action.buttons === undefined || action.buttons.length === 0
        ? t('automation.stepSummary.notify', 'Notify: {{text}}', {
            text: clip(action.title ?? action.body),
          })
        : t('automation.stepSummary.notifyButtons', 'Notify: {{text}}, with {{count}} buttons', {
            text: clip(action.title ?? action.body),
            count: action.buttons.length,
          })
    case 'probe':
      return t('automation.stepSummary.probe', 'Check {{host}}:{{port}}', {
        host: action.host,
        port: action.port,
      })
    case 'http-request':
      return t('automation.stepSummary.http', '{{method}} {{url}}', {
        method: action.method,
        url: clip(action.url),
      })
    case 'action':
      return t('automation.stepSummary.runAction', 'Run an action')
    case 'choose':
      return t('automation.stepSummary.choose', 'Choose between {{count}} cases', {
        count: action.branches.length,
      })
    case 'parallel':
      return t('automation.stepSummary.parallel', 'Run {{count}} steps together', {
        count: action.steps.length,
      })
    case 'repeat':
      return repeatText(action, ctx)
    case 'code':
      return t('automation.stepSummary.code', 'Run custom code')
  }
}

/**
 * The line as tokens: template words, device names and filled-in values are
 * told apart so the card can emphasise the names. A command step spells its
 * device and values out; every other step is plain text.
 */
export function stepSummaryTokens(
  action: AutomationAction,
  ctx: StepSummaryContext,
): readonly SentenceToken[] {
  const body: readonly SentenceToken[] =
    action.kind === 'command'
      ? commandTokens(action, ctx)
      : [{ kind: 'text', text: bodyOf(action, ctx) }]
  const guard = guardOf(action)
  if (guard === undefined) return body
  const lead = ctx.t('automation.stepSummary.if', 'If {{what}}', {
    what: whenText(guard, ctx),
  })
  return [{ kind: 'text', text: `${lead} · ` }, ...body]
}

/** The line as plain text (title, search): the step's effect, led by its condition. */
export function stepSummary(action: AutomationAction, ctx: StepSummaryContext): string {
  return sentenceText(stepSummaryTokens(action, ctx))
}
