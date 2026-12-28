/** The battery of a device with a style: how much is left as a bar, or in words. */
import type { BatteryStatus } from '@dominevo/types'
import type { DashboardWidgetLook } from '@dominevo/types/client'
import { BATTERY_BADGE_LOW_KEY, binaryBatteryIsLow, cn, Progress } from '@dominevo/ui-library'
import { BatteryWarning, CircleHelp } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridSize } from '../../model/layout'
import { MissingTile, NotReadLink, Waiting } from '../TileCard'
import { IconTile, type IconTileProps, TONE_FILL, UNKNOWN_ICON } from '../TileFrame'
import { type BatteryFacts, useBattery, useBatteryFacts } from '../use-battery'
import { Header } from './parts'
import { SimpleView, type SimpleViewProps } from './SimpleTile'

/** From here there is room for "Battery low". */
const WIDE = 4

export interface BatteryFormProps {
  readonly deviceId: number
  readonly name: string
  readonly look: DashboardWidgetLook | undefined
  readonly size: GridSize
  readonly drawnIn: 'simple' | 'chart'
  readonly oneCell: SimpleViewProps['oneCell']
}

interface KnownProps extends Omit<BatteryFormProps, 'deviceId' | 'drawnIn'> {
  readonly facts: BatteryFacts
}

const isLow = ({ fill }: BatteryFacts): boolean => fill === 'danger' || fill === 'warning'

const iconOf = (facts: BatteryFacts, size: IconTileProps['size']): ReactNode =>
  facts.level === null ? (
    <IconTile icon={CircleHelp} className={UNKNOWN_ICON} size={size} />
  ) : (
    <IconTile icon={facts.icon} className={TONE_FILL[facts.fill]} size={size} />
  )

/** What it is doing, else whether it is low; a source without a number says that as its value. */
function useStateWord(): (facts: BatteryFacts, wide: boolean) => string {
  const { t } = useTranslation()
  return (facts, wide) => {
    if (facts.level === null) return t('dashboards.tile.unknown')
    if (facts.charge !== null) return facts.charge
    if (facts.binary || !isLow(facts)) return facts.word
    return t(wide ? 'dashboards.style.batteryLow' : BATTERY_BADGE_LOW_KEY)
  }
}

function SimpleBattery({ facts, name, look, size, oneCell }: KnownProps): ReactNode {
  const { t } = useTranslation()
  const stateWord = useStateWord()
  const { level, value, binary } = facts
  const unknown = t('dashboards.tile.unknown')
  const line =
    level === null
      ? unknown
      : binary
        ? t(`uiLibrary.batteryBadge.${binaryBatteryIsLow(level) ? 'titleLow' : 'titleNormal'}`)
        : t('dashboards.style.batteryAt', { value })
  return (
    <SimpleView
      state={level === null ? 'unknown' : 'plain'}
      texts={{ short: level === null ? unknown : value, line, rest: stateWord(facts, true) }}
      icon={(iconSize) => iconOf(facts, iconSize)}
      name={name}
      nameHidden={look?.title === 'hidden'}
      size={size}
      oneCell={oneCell}
    />
  )
}

function LevelForm({ facts, name, look, size }: KnownProps): ReactNode {
  const word = useStateWord()(facts, size.w >= WIDE)
  const { level, value, binary, barTone } = facts
  const nameHidden = look?.title === 'hidden'
  const state = level === null ? 'unknown' : 'plain'
  const bar = level !== null && !binary && (
    // The value is said beside it.
    <div aria-hidden className="mt-auto">
      <Progress value={level} tone={barTone} />
    </div>
  )
  if (size.h === 1) {
    return (
      <div data-look={state} className="flex h-full flex-col bg-surface p-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p
              className={
                nameHidden
                  ? 'sr-only'
                  : 'truncate text-sm font-semibold leading-4.5 text-foreground'
              }
            >
              {name}
            </p>
            <p className="truncate text-xs leading-4 text-foreground-muted">{word}</p>
          </div>
          <p className="shrink-0 text-2xl font-semibold leading-7.5 tabular-nums text-foreground">
            {value}
          </p>
        </div>
        {bar}
      </div>
    )
  }
  return (
    <div data-look={state} className="flex h-full flex-col bg-surface p-3">
      <Header
        control={{ icon: iconOf(facts, 'small'), name, nameHidden, line: word, problem: null }}
      />
      <p
        className={cn(
          'my-auto truncate font-semibold tabular-nums text-foreground',
          binary ? 'text-3xl' : 'text-5xl',
        )}
      >
        {value}
      </p>
      {bar}
    </div>
  )
}

function KnownBattery(
  props: Omit<BatteryFormProps, 'deviceId'> & { readonly status: BatteryStatus | null },
): ReactNode {
  const { status, drawnIn, ...rest } = props
  const facts = useBatteryFacts(status, rest.look)
  const Form = drawnIn === 'simple' || rest.size.w === 1 ? SimpleBattery : LevelForm
  return <Form facts={facts} {...rest} />
}

export function BatteryForm({ deviceId, ...props }: BatteryFormProps): ReactNode {
  const { t } = useTranslation()
  const read = useBattery(deviceId)
  const { name, look, size, oneCell } = props
  if (read.status === 'pending') return <Waiting />
  if (read.status === 'ok') return <KnownBattery status={read.data} {...props} />
  const isDenied = read.status === 'denied'
  if (size.w === 1) {
    const words = t(isDenied ? 'dashboards.tile.unavailable' : 'dashboards.tile.notRead')
    return (
      <SimpleView
        state="unknown"
        texts={{ short: words, line: words, rest: '' }}
        icon={(iconSize) => (
          <IconTile icon={BatteryWarning} className={UNKNOWN_ICON} size={iconSize} />
        )}
        name={name}
        nameHidden={look?.title === 'hidden'}
        size={size}
        oneCell={oneCell}
      />
    )
  }
  if (isDenied) return <MissingTile name={name} line={t('dashboards.tile.unavailable')} />
  return (
    <MissingTile icon={BatteryWarning} name={name} line={<NotReadLink onPress={read.retry} />} />
  )
}
