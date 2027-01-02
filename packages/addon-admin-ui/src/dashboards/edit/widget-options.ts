/** The options of a widget while they are being chosen, and what a dashboard stores of them. Pure. */
import type { DashboardAccent, DashboardWidget, DashboardWidgetStyle } from '@dominevo/types/client'
import type { WidgetOptions } from '../model/draft'
import { textSetting } from '../widgets/widget-props'

export type AccentChoice = DashboardAccent | 'auto'
export type TapChoice = 'usual' | 'device' | 'page' | 'none'

export interface LookDraft {
  readonly title: string
  readonly titleHidden: boolean
  readonly icon: string | null
  readonly accent: AccentChoice
  readonly tap: TapChoice
  /** The page `tap` opens; kept while something else is chosen. */
  readonly pageId: string | null
}

export function lookDraftOf(widget: DashboardWidget): LookDraft {
  const { look, tap } = widget
  return {
    title: textSetting(widget, 'title') ?? '',
    titleHidden: look?.title === 'hidden',
    icon: look?.icon ?? null,
    accent: look?.accent ?? 'auto',
    tap: tap?.kind ?? 'usual',
    pageId: tap?.kind === 'page' ? tap.pageId : null,
  }
}

/** A default is not stored; what this version does not know stays. */
function storedLook(old: WidgetOptions['look'], draft: LookDraft): WidgetOptions['look'] {
  const { title: _title, icon: _icon, accent: _accent, ...others } = old ?? {}
  const look = {
    ...others,
    ...(draft.titleHidden && { title: 'hidden' as const }),
    ...(draft.icon !== null && { icon: draft.icon }),
    ...(draft.accent !== 'auto' && { accent: draft.accent }),
  }
  return Object.keys(look).length === 0 ? undefined : look
}

function storedTap(old: WidgetOptions['tap'], { tap, pageId }: LookDraft): WidgetOptions['tap'] {
  if (tap === 'usual') return undefined
  if (tap !== 'page') return old?.kind === tap ? old : { kind: tap }
  if (pageId === null) return undefined
  return old?.kind === 'page' ? { ...old, pageId } : { kind: 'page', pageId }
}

/** Every option of `widget`, with its look and its tap as chosen. */
export const withLook = (widget: DashboardWidget, draft: LookDraft): WidgetOptions => ({
  look: storedLook(widget.look, draft),
  tap: storedTap(widget.tap, draft),
  visible: widget.visible,
})

/** With `style`, or as they are without one: a stored one this version does not know stays. */
export const withStyle = (
  options: WidgetOptions,
  style: DashboardWidgetStyle | null,
): WidgetOptions => (style === null ? options : { ...options, look: { ...options.look, style } })

/** A setting left empty is not stored; what this version does not know stays. */
export function withSetting(
  config: DashboardWidget['config'],
  key: string,
  value: string | number | readonly string[],
): DashboardWidget['config'] {
  const { [key]: _old, ...others } = config
  return typeof value !== 'number' && value.length === 0 ? others : { ...others, [key]: value }
}
