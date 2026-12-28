/** The simple style: what the device is and how it is, without anything to press on it. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import { CloudOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridSize } from '../../model/layout'
import { usePlaying } from '../large/use-playing'
import { IconTile, UNKNOWN_ICON } from '../TileFrame'
import { isLit, TileIcon } from '../TileIcon'
import { type SimpleTexts, simpleTextsOf } from './simple-texts'

/** From here the value stands by itself at the end of the line. */
const LARGE_VALUE_COLUMNS = 4

export interface SimpleTileProps {
  readonly tile: DeviceTile
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
  /** In one cell: what stands under the icon. */
  readonly oneCell: 'value' | 'name'
}

interface TileFacts {
  readonly look: 'lit' | 'plain' | 'unknown' | 'offline'
  readonly texts: SimpleTexts
}

function useFacts(tile: DeviceTile): TileFacts {
  const { t, i18n } = useTranslation()
  if (tile.state === 'offline' || tile.state === 'unknown') {
    const words = t(`dashboards.tile.${tile.state}`)
    return { look: tile.state, texts: { short: words, line: words, rest: '' } }
  }
  const texts = simpleTextsOf(tile, {
    language: i18n.language,
    now: (value) => t('dashboards.large.now', { value }),
  })
  return { look: isLit(tile) ? 'lit' : 'plain', texts }
}

/** Longer than this, the one line of a cell is written smaller and may take two rows. */
const SHORT_LENGTH = 8

function SimpleFace(props: SimpleTileProps & { readonly about?: string | undefined }): ReactNode {
  const { tile, name, look, size, oneCell, about } = props
  const { look: state, texts } = useFacts(tile)
  return (
    <SimpleView
      state={state}
      texts={texts}
      icon={(iconSize) =>
        state === 'offline' ? (
          <IconTile icon={CloudOff} className={UNKNOWN_ICON} size={iconSize} />
        ) : (
          <TileIcon tile={tile} look={look} unknown={state === 'unknown'} size={iconSize} />
        )
      }
      name={name}
      nameHidden={look?.title === 'hidden'}
      size={size}
      oneCell={oneCell}
      about={about}
    />
  )
}

export interface SimpleViewProps extends Pick<SimpleTileProps, 'name' | 'size' | 'oneCell'> {
  readonly state: TileFacts['look']
  readonly texts: SimpleTexts
  readonly icon: (size: 'medium' | 'large') => ReactNode
  readonly nameHidden: boolean
  /** Under the name, in the place of the state. */
  readonly about?: string | undefined
}

export function SimpleView(props: SimpleViewProps): ReactNode {
  const { state, texts, icon: iconAt, name, nameHidden, size, oneCell, about } = props
  const small = size.w === 1
  const known = state === 'lit' || state === 'plain'
  const icon = iconAt(small ? 'medium' : 'large')
  if (small) {
    const [seen, heard] = oneCell === 'name' ? [name, texts.short] : [texts.short, name]
    return (
      <div
        data-look={state}
        className="flex h-full flex-col items-center justify-center gap-1.5 bg-surface p-1.5"
      >
        {icon}
        <span className="sr-only">{heard}</span>
        <p
          className={cn(
            'max-w-full text-center font-semibold',
            known ? 'text-foreground' : 'text-foreground-muted',
            known && seen.length <= SHORT_LENGTH
              ? 'truncate text-sm leading-4.5'
              : 'line-clamp-2 break-words text-label leading-3.75',
          )}
        >
          {seen}
        </p>
      </div>
    )
  }
  const large = known && size.w >= LARGE_VALUE_COLUMNS
  const line = about ?? (large ? texts.rest : texts.line)
  return (
    <div data-look={state} className="flex h-full items-center gap-2.5 bg-surface p-3">
      {icon}
      <div className="min-w-0 flex-1">
        <p
          className={
            nameHidden ? 'sr-only' : 'truncate text-sm font-semibold leading-4.5 text-foreground'
          }
        >
          {name}
        </p>
        {line !== '' && (
          <p
            className={cn(
              nameHidden
                ? 'text-sm font-semibold leading-4.5 text-foreground'
                : 'text-xs leading-4 text-foreground-muted',
              known ? 'truncate' : 'line-clamp-2',
            )}
          >
            {line}
          </p>
        )}
      </div>
      {large && (
        <p className="max-w-3/5 shrink-0 truncate text-2xl font-semibold leading-7.5 tabular-nums text-foreground">
          {texts.short}
        </p>
      )}
    </div>
  )
}

/** A player says what it plays where another device says its state. */
function SimplePlayer(props: SimpleTileProps): ReactNode {
  const { playing } = usePlaying(props.tile)
  return <SimpleFace {...props} about={playing?.title ?? undefined} />
}

export function SimpleTile(props: SimpleTileProps): ReactNode {
  return props.tile.kind === 'media' ? <SimplePlayer {...props} /> : <SimpleFace {...props} />
}
