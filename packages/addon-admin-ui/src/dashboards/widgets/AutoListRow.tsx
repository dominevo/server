/** One device of an automatic list: what it is, how it is now, and its own command. */
import type { DeviceTile } from '@dominevo/types'
import { cn, IconButton, Skeleton } from '@dominevo/ui-library'
import { CloudOff, RefreshCw } from 'lucide-react'
import { type ReactNode, useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext, useTile } from '../data/page-tiles'
import type { AutoRow } from '../data/pressed-rows'
import { mainAction } from '../model/tile-controls'
import { numberText } from './number-text'
import { PressTarget, usePress } from './press'
import { isNumeric, KIND_ICONS, type RuleKind } from './rule-texts'
import { useCardOpening } from './Tap'
import { ControlsHidden, NotReadLink } from './TileCard'
import { TONE_FILL, toneClass, useIcon } from './TileFrame'
import { useTileCommands } from './use-tile-commands'

const ROW = 'flex min-h-11.5 items-center gap-2.5 border-b border-border py-1.5 last:border-b-0'

export interface ListedNumber {
  readonly unit: string
  readonly decimals: number | null
}

interface RowProps {
  readonly kind: RuleKind
  readonly row: AutoRow
  /** How the number the rule compares is written. */
  readonly number: ListedNumber
  /** A press on it opens the card of its device: nothing else was chosen for the whole list. */
  readonly opensCard: boolean
  /** Its command is on its way (`true`), or did not run after all (`false`). */
  readonly onPress: (sent: boolean) => void
}

/** As the card of a device draws them. */
const LOW_BATTERY_PERCENT = 20
const EMPTY_BATTERY_PERCENT = 10

function numberTone(kind: RuleKind, value: number): keyof typeof TONE_FILL {
  if (kind !== 'battery' || value >= LOW_BATTERY_PERCENT) return 'muted'
  return value < EMPTY_BATTERY_PERCENT ? 'danger' : 'warning'
}

interface RunButtonProps {
  readonly deviceId: number
  readonly tile: DeviceTile
  readonly commands: ReturnType<typeof useTileCommands>
  readonly onPress: (sent: boolean) => void
}

function RunButton({ tile, commands, onPress }: RunButtonProps): ReactNode {
  const action = mainAction(tile)
  const Icon = useIcon(action?.icon)
  if (action === null) return null
  const { command, label, confirm, needsInput } = action
  const run = async (): Promise<void> => {
    // A question comes first: until it is answered nothing is on its way.
    if (!confirm && needsInput !== true) onPress(true)
    onPress(await commands.ask({ command, label: label.text, confirm, needsInput }))
  }
  return (
    <IconButton
      type="button"
      size="lg"
      variant="ghost"
      icon={Icon}
      className="shrink-0"
      aria-label={`${label.text}: ${tile.name}`}
      title={label.text}
      disabled={commands.blocked}
      onClick={() => void run()}
    />
  )
}

function DeviceRow({
  kind,
  row,
  number,
  opensCard,
  onPress,
  tile,
}: RowProps & { tile: DeviceTile }): ReactNode {
  const { t, i18n } = useTranslation()
  const commands = useTileCommands(row.deviceId, tile)
  const still = useContext(ControlsHidden)
  const card = useCardOpening(row.deviceId, tile.name)
  const opening = opensCard ? card : null
  const press = usePress(() => opening?.open())
  // The state it had when its button was pressed: until the hub says another, nothing is claimed.
  const [stateBefore, setStateBefore] = useState<string | null>(null)
  const own = useIcon(tile.icon)
  const offline = tile.state === 'offline'
  const Icon = offline ? CloudOff : row.value !== null ? KIND_ICONS[kind] : own
  const waiting = row.pressed && tile.state === stateBefore
  const lit = tile.lit === true && tile.tone !== 'muted' && !waiting
  const paint =
    row.value !== null
      ? TONE_FILL[numberTone(kind, row.value)]
      : toneClass(waiting ? 'muted' : tile.tone, lit)
  const state = offline ? t('dashboards.tile.offline') : (tile.value?.text ?? tile.stateText.text)
  const said =
    row.value === null
      ? waiting
        ? '…'
        : state
      : `${numberText(row.value, number.decimals, i18n.language)} ${number.unit}`.trim()
  return (
    <li
      className={cn(
        ROW,
        row.pressed && !lit && 'opacity-60',
        opening !== null && 'relative cursor-pointer',
      )}
      data-pressed={row.pressed}
      {...(opening !== null && press)}
    >
      <span className={cn('grid size-7 shrink-0 place-items-center rounded-md', paint)}>
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold leading-4.5 text-foreground">{tile.name}</p>
        {commands.problem !== null ? (
          <p role="status" className="text-xs leading-4 text-danger">
            {commands.problem}
          </p>
        ) : (
          row.room !== null && (
            <p className="truncate text-xs leading-4 text-foreground-muted">{row.room}</p>
          )
        )}
      </div>
      <span className="max-w-2/5 shrink-0 truncate text-sm tabular-nums text-foreground">
        {said}
      </span>
      {/* What a device can do has nothing to say about a number that is compared. */}
      {!still && !isNumeric(kind) && (
        <RunButton
          deviceId={row.deviceId}
          tile={tile}
          commands={commands}
          onPress={(sent) => {
            if (sent) setStateBefore(tile.state)
            onPress(sent)
          }}
        />
      )}
      {opening !== null && (
        <PressTarget label={opening.label} onPress={opening.open} className="rounded-md" />
      )}
    </li>
  )
}

export function AutoListRow(props: RowProps): ReactNode {
  const { t } = useTranslation()
  const { reload } = usePageTilesContext()
  const read = useTile(props.row.deviceId)
  switch (read.status) {
    case 'ok':
      return <DeviceRow {...props} tile={read.tile} />
    case 'pending':
      return (
        <li className={ROW}>
          <Skeleton className="h-7 w-full" />
        </li>
      )
    case 'failed':
      return (
        <li className={cn(ROW, 'text-xs text-foreground-muted')}>
          <RefreshCw className="size-4 shrink-0" aria-hidden />
          <NotReadLink onPress={reload} />
        </li>
      )
    case 'gone':
      // It was in the list a moment ago: the next answer is without it.
      return (
        <li className={cn(ROW, 'text-xs text-foreground-muted')}>
          {t('dashboards.tile.unavailable')}
        </li>
      )
  }
}
