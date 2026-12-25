/** The time, to be read from across the room, and the date. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMinute } from './use-minute'
import { type CoreWidgetProps, textSetting } from './widget-props'

type FormatOf = (options: Intl.DateTimeFormatOptions) => Intl.DateTimeFormat

/** A zone this browser does not know reads as the one of the screen. */
function formatsIn(language: string, timeZone: string | undefined): FormatOf {
  return (options) => {
    try {
      return new Intl.DateTimeFormat(language, { ...options, timeZone })
    } catch {
      return new Intl.DateTimeFormat(language, options)
    }
  }
}

export function ClockWidget({ widget }: CoreWidgetProps): ReactNode {
  const { i18n } = useTranslation()
  const now = useMinute()
  const formatOf = formatsIn(i18n.language, textSetting(widget, 'timeZone'))
  const time = formatOf({ hour: '2-digit', minute: '2-digit' }).formatToParts(now)
  const title = textSetting(widget, 'title')
  return (
    <div className="@container h-full bg-surface">
      <div className="flex h-full items-center justify-between gap-3 px-4">
        <time
          dateTime={new Date(now).toISOString()}
          className="shrink-0 text-3xl font-semibold tabular-nums text-foreground @[15rem]:text-5xl"
        >
          {time.map(({ type, value }) =>
            // "PM" at the size of the digits would leave no room for the date.
            type === 'dayPeriod' ? (
              <span key={type} className="text-base">
                {value}
              </span>
            ) : (
              value
            ),
          )}
        </time>
        <div className="hidden min-w-0 text-right text-sm text-foreground-muted @[11rem]:block">
          {title !== undefined && <p className="truncate text-xs">{title}</p>}
          <p className="truncate font-semibold text-foreground">
            {formatOf({ weekday: 'long' }).format(now)}
          </p>
          <p className="truncate">{formatOf({ day: 'numeric', month: 'long' }).format(now)}</p>
        </div>
      </div>
    </div>
  )
}
