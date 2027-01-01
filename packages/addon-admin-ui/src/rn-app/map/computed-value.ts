/** One number out of several devices. A missing one is said to be missing: it is never drawn as 0. */
import { readComputedValue } from '@dominevo/types'
import type { AutoRead } from '../../dashboards/data/auto-widgets'
import { textSetting } from '../../dashboards/model/widget-name'
import { numberText } from '../../dashboards/widgets/number-text'
import { autoName } from '../../dashboards/widgets/rule-words'
import {
  hasRemoved,
  madeOfText,
  noValueText,
  oldNoValueText,
  partialText,
} from '../../dashboards/widgets/value-words'
import type { ValueTileData } from '../tiles/ValueTile'
import { sayWith } from '../words'
import { drawingSize, type MapContext } from './context'
import { stateOf } from './state'

export interface ComputedDrawn {
  readonly data: ValueTileData
  /** A press reads again. */
  readonly retry?: boolean
}

const NOT_READ = {
  pending: 'dashboardsApp.tile.loading',
  failed: 'dashboardsApp.tile.unread',
  'needs-update': 'dashboardsApp.auto.hubNeedsUpdate',
  ok: 'dashboardsApp.auto.notUnderstood',
} as const

export function computedDrawn(context: MapContext, read: AutoRead): ComputedDrawn {
  const { widget, text, language, size, stale } = context
  const say = sayWith(text)
  const typed = textSetting(widget, 'title')
  const title =
    typed ?? autoName(widget, { t: say, language }) ?? text('dashboardsApp.widget.computed-value')
  const card = {
    size: drawingSize(size, 1),
    title,
    ...(widget.look?.title === 'hidden' && { titleHidden: true }),
  }
  const saying = (line: string, retry?: boolean): ComputedDrawn => ({
    data: { ...card, ...stateOf(context, 'unknown'), value: null, line, wraps: true },
    ...(retry && { retry }),
  })
  const parsed = readComputedValue(widget.config)
  if (!parsed.ok) return saying(text('dashboardsApp.auto.notUnderstood'))
  const answer = read.status === 'ok' && read.answer.kind === 'value' ? read.answer : null
  if (answer === null) return saying(text(NOT_READ[read.status]), read.status === 'failed')
  const { op } = parsed.spec
  const removed = hasRemoved(parsed.spec)
  const { value, decimals, total, tone } = answer
  if (value === null) {
    return saying((stale ? oldNoValueText : noValueText)(answer, say, removed))
  }
  const unit = op === 'count' ? say('dashboards.value.outOf', { total }) : answer.unit
  const partial = partialText(op, answer, say, removed)
  const old = text('dashboardsApp.auto.old')
  const line = (): string => {
    if (partial !== null) {
      const said = stale && removed ? say('dashboards.value.removed') : partial
      return stale ? `${said} · ${old}` : said
    }
    if (stale) return old
    if (op === 'count') return total === 0 ? text('dashboardsApp.auto.noDevice') : ''
    // The name above says what it is made of, where nothing was typed.
    return typed === undefined ? '' : madeOfText(op, total, say)
  }
  return {
    data: {
      ...card,
      ...stateOf(context),
      value: `${numberText(value, decimals, language)} ${unit}`.trim(),
      line: line(),
      ...(tone !== 'normal' && { valueTone: tone }),
    },
  }
}
