/** The simple style: what the device is and how it is, without anything to press on it. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import { CloudOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridSize } from '../../model/layout'
import { isSilent } from '../../model/room-tiles'
import type { TileReadingWords } from '../../model/second-reading'
import { CameraDot } from '../CameraWidget'
import { ReadingLine } from '../ReadingLine'
import { usePlaying } from '../large/use-playing'
import { IconTile, UNKNOWN_ICON } from '../TileFrame'
import { isLit, TileIcon } from '../TileIcon'
import { UNKNOWN_WORD } from '../unknown-word'
import { READING_WORDS, type SimpleTexts, simpleTextsOf } from './simple-texts'

/** From here the value stands by itself at the end of the line. */
const LARGE_VALUE_COLUMNS = 4

export interface SimpleTileProps {
  readonly tile: DeviceTile
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
  /** In one cell: what stands under the icon. */
  readonly oneCell: 'value' | 'name'
  /** A press on it opens the card, and not a page or nothing. */
  readonly opensCard: boolean
  /** In one cell: its state and a number beside it. */
  readonly reading?: TileReadingWords | null
}

interface TileFacts {
  readonly look: 'lit' | 'plain' | 'unknown' | 'offline'
  readonly texts: SimpleTexts
}

function useFacts(tile: DeviceTile): TileFacts {
  const { t, i18n } = useTranslation()
  if (tile.state === 'offline' || tile.state === 'unknown') {
    const words = t(`dashboards.tile.${tile.state}`)
    // Under an icon there is no room for them in every language.
    const cell = t(tile.state === 'offline' ? 'dashboards.room.noAnswer' : UNKNOWN_WORD)
    return { look: tile.state, texts: { short: words, line: words, rest: '', cell } }
  }
  const texts = simpleTextsOf(tile, {
    language: i18n.language,
    now: (value) => t('dashboards.large.now', { value }),
    playing: t('dashboards.style.playing'),
    playingCell: t('dashboards.style.playingCell'),
    online: t('dashboards.style.online'),
  })
  return { look: isLit(tile) ? 'lit' : 'plain', texts }
}

/** Longer than this, the one line of a cell is written smaller and may take two rows. */
const SHORT_LENGTH = 8

interface SimpleFaceProps extends SimpleTileProps {
  readonly about?: string | undefined
  readonly trailing?: ReactNode
}

function SimpleFace(props: SimpleFaceProps): ReactNode {
  const { tile, name, look, size, oneCell, about, trailing, reading } = props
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
      trailing={trailing}
      reading={reading}
    />
  )
}

export interface SimpleViewProps extends Pick<SimpleTileProps, 'name' | 'size' | 'oneCell'> {
  readonly state: TileFacts['look']
  readonly texts: SimpleTexts
  readonly icon: (size: 'small' | 'medium' | 'large') => ReactNode
  readonly nameHidden: boolean
  /** Under the name, in the place of the state. */
  readonly about?: string | undefined
  /** At the end of four cells, in the place of the large value. */
  readonly trailing?: ReactNode
  /** Under all the words, at every size. */
  readonly credit?: ReactNode
  /** A long line takes the rows there are: three, or two over a credit. */
  readonly wrap?: boolean
  readonly reading?: TileReadingWords | null | undefined
}

export function SimpleView(props: SimpleViewProps): ReactNode {
  const { state, texts, icon: iconAt, name, nameHidden, size, oneCell, about, trailing } = props
  const { credit, wrap = false, reading } = props
  const small = size.w === 1
  const known = state === 'lit' || state === 'plain'
  // Two rows of a credit take their room from the icon.
  const icon = iconAt(!small ? 'large' : credit === undefined ? 'medium' : 'small')
  if (small) {
    const { short, cell = short } = texts
    const seen = oneCell === 'name' ? name : cell
    const isWhole = seen === name || seen === short
    const heard = oneCell === 'name' ? short : isWhole ? name : `${name}, ${short}`
    const said = (
      <p
        aria-hidden={!isWhole}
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
    )
    return (
      <div
        data-look={state}
        className={cn(
          'flex h-full flex-col items-center justify-center bg-surface p-1.5',
          credit === undefined ? 'gap-1.5' : 'gap-0.5',
        )}
      >
        {icon}
        <span className="sr-only">{heard}</span>
        {reading && known ? (
          <ReadingLine name={name} reading={reading}>
            {said}
          </ReadingLine>
        ) : (
          said
        )}
        {credit}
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
              wrap && credit === undefined
                ? 'line-clamp-3'
                : known && !wrap
                  ? 'truncate'
                  : 'line-clamp-2',
            )}
          >
            {line}
          </p>
        )}
        {credit !== undefined && <div className="flex min-w-0 leading-4">{credit}</div>}
      </div>
      {large && trailing}
      {large && trailing === undefined && (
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

/** In four cells its state is a small light, and the line says what a press is for. */
function SimpleCamera(props: SimpleTileProps): ReactNode {
  const { tile, size, opensCard } = props
  const { t } = useTranslation()
  const { texts } = useFacts(tile)
  if (size.w < LARGE_VALUE_COLUMNS || isSilent(tile)) return <SimpleFace {...props} />
  return (
    <SimpleFace
      {...props}
      about={opensCard ? t('dashboards.style.tapToSee') : undefined}
      trailing={
        <p className="flex shrink-0 items-center gap-2 text-xs leading-4 text-foreground-muted">
          <CameraDot state={tile.state} />
          {texts.short}
        </p>
      }
    />
  )
}

/** The value stands large: under the name, what it is a value of. */
function SimpleReading(props: SimpleTileProps): ReactNode {
  const { tile, size } = props
  const { t } = useTranslation()
  const word = READING_WORDS[tile.role]
  // A value beside the state is another reading of the sensor.
  const isSaid = size.w >= LARGE_VALUE_COLUMNS && word !== undefined && tile.value === null
  return (
    <SimpleFace
      {...props}
      about={isSaid && !isSilent(tile) ? t(`uiLibrary.deviceMeta.role.${word}`) : undefined}
    />
  )
}

export function SimpleTile(props: SimpleTileProps): ReactNode {
  switch (props.tile.kind) {
    case 'media':
      return <SimplePlayer {...props} />
    case 'camera':
      return <SimpleCamera {...props} />
    case 'sensor-measurement':
      return <SimpleReading {...props} />
    default:
      return <SimpleFace {...props} />
  }
}
