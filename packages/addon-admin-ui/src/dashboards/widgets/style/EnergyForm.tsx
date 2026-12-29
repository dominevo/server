/** The energy of the house with a style: its parts side by side, or the first of them in words. */
import type { DeviceTile, EnergySystemStatus } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { CardIcon, cn } from '@dominevo/ui-library'
import { Zap } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridSize } from '../../model/layout'
import { type EnergyNode, energyNodes } from '../energy-nodes'
import { ENERGY_GLYPHS, energyText, useEnergy, useTodayText } from '../energy-read'
import { Waiting } from '../TileCard'
import { TONE_FILL, UNKNOWN_ICON } from '../TileFrame'
import { TileIcon } from '../TileIcon'
import { MissingForm } from './MissingForm'
import { Header } from './parts'
import { UNKNOWN_WORD } from '../unknown-word'
import { SimpleView } from './SimpleTile'

/** From here the parts are in one line, with what goes between them. */
const WIDE = 4
/** Two rows of two; one more part takes a third column. */
const IN_SQUARE = 4

export interface EnergyFormProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
  readonly drawnIn: 'simple' | 'chart'
}

interface PartProps {
  readonly part: EnergyNode
  /** `bare` = in one row there is no room for a field of colour. */
  readonly icon: 'bare' | 'small' | 'large'
}

const ICONS: Readonly<Record<PartProps['icon'], readonly [field: string, glyph: string]>> = {
  bare: ['size-5.5', 'size-5.5'],
  small: ['size-9 rounded-lg', 'size-4.5'],
  large: ['size-11 rounded-xl', 'size-5'],
}

function Part({ part, icon }: PartProps): ReactNode {
  const { t, i18n } = useTranslation()
  const { id, value, flow, tone } = part
  const [field, glyph] = ICONS[icon]
  return (
    <li className="flex min-w-0 flex-col items-center text-center">
      <span
        className={cn(
          'grid shrink-0 place-items-center',
          field,
          icon === 'bare'
            ? value === null
              ? 'text-foreground-subtle'
              : 'text-foreground'
            : value === null
              ? UNKNOWN_ICON
              : TONE_FILL[tone],
        )}
      >
        <CardIcon glyph={ENERGY_GLYPHS[id]} className={glyph} />
      </span>
      <span className="mt-1 whitespace-nowrap text-sm font-semibold leading-4.5 tabular-nums text-foreground">
        {energyText(value, i18n.language)}
      </span>
      <span className="whitespace-nowrap text-xs leading-4 text-foreground-muted">
        {t(`dashboards.energy.part.${id}`)}
        {flow !== null && (
          <span className="sr-only">{`, ${t(`uiLibrary.deviceCard.energy.${flow}`)}`}</span>
        )}
      </span>
    </li>
  )
}

/** What the house takes and gives, side by side. */
export function EnergyParts({
  parts,
  size,
}: {
  readonly parts: readonly EnergyNode[]
  readonly size: GridSize
}) {
  if (size.w < WIDE) {
    return (
      <ul
        className={cn(
          'grid h-full place-items-center gap-y-1',
          parts.length > IN_SQUARE ? 'grid-cols-3' : 'grid-cols-2',
        )}
      >
        {parts.map((part) => (
          <Part key={part.id} part={part} icon="small" />
        ))}
      </ul>
    )
  }
  if (size.h === 1) {
    return (
      <ul className="flex h-full items-center justify-around">
        {parts.map((part) => (
          <Part key={part.id} part={part} icon="bare" />
        ))}
      </ul>
    )
  }
  return (
    <ul className="flex w-full items-start justify-between">
      {parts.map((part, at) => (
        <Fragment key={part.id}>
          {at > 0 && (
            <li
              aria-hidden
              className="mx-1 mt-5.5 min-w-0 flex-1 border-t-2 border-dashed border-border-strong"
            />
          )}
          <Part part={part} icon="large" />
        </Fragment>
      ))}
    </ul>
  )
}

type KnownProps = Omit<EnergyFormProps, 'deviceId' | 'drawnIn'> & {
  /** `null` = it has reported nothing. */
  readonly status: EnergySystemStatus | null
}

function ChartedEnergy({ status, tile, name, look, size }: KnownProps): ReactNode {
  const { t } = useTranslation()
  const todayText = useTodayText()
  const parts = status === null ? [] : energyNodes(status)
  const nameHidden = look?.title === 'hidden'
  const isUnknown = status === null
  const hasHeader = parts.length === 0 || (size.w >= WIDE && size.h > 1)
  const line = isUnknown
    ? t('dashboards.tile.unknown')
    : parts.length === 0
      ? t('dashboards.energy.nothing')
      : todayText(status)
  return (
    <div
      data-look={isUnknown ? 'unknown' : 'plain'}
      className="flex h-full flex-col gap-3 bg-surface p-3"
    >
      {hasHeader ? (
        <Header
          wrap
          control={{
            icon: <TileIcon tile={tile} look={look} unknown={isUnknown} />,
            name,
            nameHidden,
            line,
            problem: null,
          }}
        />
      ) : (
        <p className="sr-only">{name}</p>
      )}
      {parts.length > 0 && (
        <div className={cn('min-h-0 flex-1', hasHeader && 'flex items-center')}>
          <EnergyParts parts={parts} size={size} />
        </div>
      )}
    </div>
  )
}

/** What the sun gives, else the next thing that is known of the house. */
const SAID_FIRST: readonly EnergyNode['id'][] = ['solar', 'house', 'grid', 'heatPump', 'storage']

function SimpleEnergy({ status, tile, name, look, size }: KnownProps): ReactNode {
  const { t, i18n } = useTranslation()
  const todayText = useTodayText()
  const parts = status === null ? [] : energyNodes(status)
  const first = SAID_FIRST.map((id) => parts.find((part) => part.id === id)).find(
    (part) => part !== undefined && part.value !== null,
  )
  const unknown = t('dashboards.tile.unknown')
  const value = first ? energyText(first.value, i18n.language) : unknown
  const line = first
    ? t(`dashboards.energy.now.${first.id === 'grid' ? (first.flow ?? 'grid') : first.id}`, {
        // The number is never parted from its unit.
        value: value.replace(' ', '\u00a0'),
      })
    : unknown
  const today = status === null ? '' : todayText(status)
  return (
    <SimpleView
      state={first ? 'plain' : 'unknown'}
      texts={
        size.w === 1
          ? { short: line, line, rest: '', cell: first ? value : t(UNKNOWN_WORD) }
          : { short: value, line, rest: today === '' || first?.id !== 'solar' ? line : today }
      }
      icon={(iconSize) => <TileIcon tile={tile} look={look} unknown={!first} size={iconSize} />}
      name={name}
      nameHidden={look?.title === 'hidden'}
      size={size}
      oneCell="value"
      wrap
    />
  )
}

export function EnergyForm({ deviceId, drawnIn, ...props }: EnergyFormProps): ReactNode {
  const { t } = useTranslation()
  const { name, size } = props
  const read = useEnergy(deviceId)
  if (read.status === 'pending') return <Waiting />
  if (read.status === 'denied')
    return <MissingForm name={name} size={size} words={t('dashboards.tile.unavailable')} />
  if (read.status === 'failed') {
    return (
      <MissingForm
        icon={Zap}
        name={name}
        size={size}
        words={t('dashboards.tile.notRead')}
        onRetry={read.retry}
      />
    )
  }
  const Form = drawnIn === 'simple' || size.w === 1 ? SimpleEnergy : ChartedEnergy
  return <Form status={read.data} {...props} />
}
